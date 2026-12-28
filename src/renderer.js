// WebGL2 volumetric renderer. bake() fills the 3D textures once; begin()/accumulate()/present()
// then produce any frame, progressively refined by the number of accumulated samples.

import * as glsl from './shaders.js';
import { drawAxes } from './axes.js';
import { MAX_LAMPS } from './lightning.js';
import { RAIN_RANGE } from './rain.js';
import { SUN_DIR } from './storm.js';

const BLOOM_LEVELS = 7;
// Voxels per 2 world units, which is the whole width of a cloud of width 1: grid for the density, sun for shadows.
// Rendering gets much slower once the volumes outgrow the GPU's cache. Wide clouds therefore have coarser shadows,
// which hardly shows, and in the preview (shrink) also a coarser density.
export const QUALITY = {
  draft: { grid: 384, sun: 352 },
  preview: { grid: 640, sun: 448, shrink: true },
  export: { grid: 1024, sun: 448 },
};
const MAX_VOLUME_BYTES = 1.4 * 2 ** 30; // Chrome refused 1.5 GiB and more on a 12 GB graphics card
const FINE_STEP = 0.0036; // distance between samples inside the cloud
const SHARPEN = 0.9;
const BOLT_BRIGHTNESS = 15;
const BOLT_THICKNESS = 1.66; // pixels in a picture 1440 pixels high
const NOISE_SIZE = 128;
const SPHERES_SIZE = 256;
const AMBIENT_SIZE = 128;
const FLASH_SIZE = 128;
const FALLS_PER_SECOND = 1.7; // of a raindrop, from cloud to ground; real rain would take minutes at this scale

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true, powerPreference: 'high-performance',
  });
  if (!gl) throw new Error('WebGL2 is not available in this browser.');
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('This GPU cannot render to float textures.');
  gl.getExtension('OES_texture_float_linear');
  gl.getExtension('EXT_float_blend');

  const program = {
    noise: createProgram(gl, glsl.FULLSCREEN_VS, glsl.NOISE_FS),
    spheres: createProgram(gl, glsl.SPHERES_VS, glsl.SPHERES_FS),
    density: createProgram(gl, glsl.FULLSCREEN_VS, glsl.DENSITY_FS),
    sun: createProgram(gl, glsl.FULLSCREEN_VS, glsl.SUN_FS),
    ambient: createProgram(gl, glsl.FULLSCREEN_VS, glsl.AMBIENT_FS),
    flash: createProgram(gl, glsl.FULLSCREEN_VS, glsl.FLASH_FS),
    flashMix: createProgram(gl, glsl.FULLSCREEN_VS, glsl.FLASH_MIX_FS),
    march: createProgram(gl, glsl.FULLSCREEN_VS, glsl.MARCH_FS),
    bolt: createProgram(gl, glsl.BOLT_VS, glsl.BOLT_FS),
    drop: createProgram(gl, glsl.DROP_VS, glsl.DROP_FS),
    combine: createProgram(gl, glsl.FULLSCREEN_VS, glsl.COMBINE_FS),
    down: createProgram(gl, glsl.FULLSCREEN_VS, glsl.DOWN_FS),
    up: createProgram(gl, glsl.FULLSCREEN_VS, glsl.UP_FS),
    final: createProgram(gl, glsl.FULLSCREEN_VS, glsl.FINAL_FS),
  };
  const framebuffer = gl.createFramebuffer();
  const emptyVao = gl.createVertexArray();
  const overlay = { canvas: new OffscreenCanvas(1, 1), texture: gl.createTexture(), key: '' };

  let scene = null;
  let voxel = 0; // size of one in the density volume
  let boltMeshes = [];
  let rain = null;
  const volumes = {};
  let targets = null;
  let frame = null;

  // -------------------------------------------------------------- baking

  /**
   * Prepare a scene (see createScene) by filling all volumes. See QUALITY.
   * Work is split into slices so the page (and GPU watchdog) stays happy.
   */
  async function bake(nextScene, { quality = QUALITY.export, onProgress = () => {} } = {}) {
    scene = nextScene;
    const { width, strikes, lamps } = scene;
    boltMeshes.forEach((mesh) => mesh.release());
    boltMeshes = strikes.map((s) => createBoltMesh(gl, s.segments));

    rain?.mesh.release();
    const { shafts, drops } = scene.rain;
    rain = { shafts, mesh: createInstancedVao(gl, drops, [4]), count: drops.length / 4 };

    const { grid, sun } = resolutions(quality, width);
    voxel = 2 / grid;
    const { spheres, shelfHeight, noiseOffset } = scene.cloud;
    const sphereMesh = createInstancedVao(gl, spheres, [4]);
    // The box around the storm at the given number of voxels per 2 units, optionally only some heights of it.
    const box = (resolution, format, levels = 1, [bottom, top] = [-1, 1]) => {
      const across = Math.round((resolution * width) / 4) * 4;
      return {
        size: [across, (resolution * (top - bottom)) / 2, across], low: [-width, bottom, -width], high: [width, top, width], format, levels,
      };
    };
    const layout = {
      uNoise: { size: [NOISE_SIZE, NOISE_SIZE, NOISE_SIZE], low: [-1, -1, -1], high: [1, 1, 1], format: gl.RGBA8, levels: 1, wrap: gl.REPEAT },
      uSpheres: box(SPHERES_SIZE, gl.R16F),
      uDensity: box(grid, gl.R8, 5, glsl.DENSITY_HEIGHTS),
      uSunDepth: box(sun, gl.R16F),
      uAmbient: box(AMBIENT_SIZE, gl.RG8),
      uFlash: box(FLASH_SIZE, gl.R16F),
    };
    for (let i = 0; i < glsl.FLASH_VOLUMES; i++) layout[`uFlash${i}`] = box(FLASH_SIZE, gl.RGBA16F);
    for (const [name, spec] of Object.entries(layout)) {
      if (String(volumes[name]?.size) !== String(spec.size)) {
        if (volumes[name]) gl.deleteTexture(volumes[name].texture);
        volumes[name] = createVolume(gl, spec);
      }
      Object.assign(volumes[name], { low: spec.low, high: spec.high });
    }
    const { uNoise, uSpheres, uDensity, uSunDepth, uAmbient } = volumes;
    const flashes = Array.from({ length: Math.ceil(lamps.length / 4) }, (_, i) => ({
      volume: volumes[`uFlash${i}`],
      uniforms: { uDensity, uVoxel: voxel, uLights: flashLights(lamps.slice(i * 4, i * 4 + 4)) },
    }));
    const steps = [
      ['Noise', uNoise, program.noise, {}],
      ['Cloud shape', uSpheres, program.spheres, {}, () => {
        gl.clearColor(glsl.SPHERE_BAND, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.MIN);
        gl.bindVertexArray(sphereMesh.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, spheres.length / 4);
        gl.disable(gl.BLEND);
      }],
      ['Cloud detail', uDensity, program.density, { uSpheres, uAnvil: scene.form === 'anvil' ? 1 : 0, uShelfHeight: shelfHeight, uNoiseOffset: noiseOffset }],
      ['Sunlight', uSunDepth, program.sun, { uDensity, uSun: SUN_DIR, uVoxel: voxel }],
      ['Sky light', uAmbient, program.ambient, { uDensity, uVoxel: voxel }],
      ...flashes.map(({ volume, uniforms }) => ['Lightning', volume, program.flash, uniforms]),
    ];
    for (const [index, [label, volume, prog, uniforms, draw = drawFullscreen]] of steps.entries()) {
      const [across, up, slices] = volume.size;
      for (let slice = 0; slice < slices; slice++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, volume.texture, 0, slice);
        gl.viewport(0, 0, across, up);
        useProgram(prog, { ...uniforms, uWidth: width, uSlice: slice, uSize: volume.size, uLow: volume.low, uHigh: volume.high });
        draw();
        if (slice % 8 === 7) {
          await gpuIdle();
          onProgress((index + slice / slices) / steps.length, label);
        }
      }
      if (volume.levels > 1) {
        gl.bindTexture(gl.TEXTURE_3D, volume.texture);
        gl.generateMipmap(gl.TEXTURE_3D);
      }
    }
    sphereMesh.release();
    onProgress(1, 'Ready');
    const error = gl.getError();
    if (error) throw new Error(`Building the storm failed (WebGL error ${error}); the GPU may be out of memory.`);
  }

  // -------------------------------------------------------------- frames

  /** Start a new frame. Follow with accumulate() one or more times, then present(). */
  function begin({ time, width, height, zoom = 1, shift = 0, rain: rainAmount = 1, axes = false, coarseness = 1 }) {
    if (targets?.width !== width || targets?.height !== height) resize(width, height);
    const { duration } = scene;
    const wrapped = ((time % duration) + duration) % duration;
    const lightning = scene.lightning(wrapped);
    frame = {
      time: wrapped, axes, zoom, rainAmount, coarseness, samples: 0,
      view: scene.camera(wrapped, { zoom, shift }),
      strikes: lightning.strikes, flashGains: new Float32Array(MAX_LAMPS),
    };
    frame.flashGains.set(lightning.lamps);
    mixFlashes();
    bindTarget(targets.sum);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    bindTarget(targets.bolt);
    gl.clear(gl.COLOR_BUFFER_BIT);
    drawBolts();
    if (rainAmount > 0) drawDrops();
  }

  function mixFlashes() {
    const { texture, size: [across, up, slices] } = volumes.uFlash;
    useProgram(program.flashMix, { ...volumes, uFlashGain: frame.flashGains, uSlice: 0 });
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, across, up);
    for (let slice = 0; slice < slices; slice++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, 0, slice);
      gl.uniform1f(program.flashMix.uniforms.get('uSlice').location, slice);
      drawFullscreen();
    }
  }

  function viewUniforms() {
    const { view, time, rainAmount } = frame;
    return {
      uRight: view.right, uUp: view.up, uToCamera: view.toCamera, uHalfHeight: view.halfHeight, uOffset: view.offset,
      uWidth: scene.width, uResolution: [targets.width, targets.height], uNoise: volumes.uNoise,
      uRainAmount: rainAmount, uShafts: rain.shafts,
      ...scene.motion(time),
    };
  }

  function drawBolts() {
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX); // overlapping joints must not add up
    boltMeshes.forEach((mesh, i) => {
      const { leader, channel, branches, beads } = frame.strikes[i];
      if (Math.max(leader, channel, branches) < 0.004) return;
      useProgram(program.bolt, {
        ...viewUniforms(), uDensity: volumes.uDensity, uLeader: leader, uBeads: beads,
        uChannel: channel * BOLT_BRIGHTNESS, uBranches: branches * BOLT_BRIGHTNESS,
        uPixel: (targets.height / 1440) * Math.sqrt(frame.zoom) * BOLT_THICKNESS,
      });
      gl.bindVertexArray(mesh.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, mesh.count);
    });
    gl.disable(gl.BLEND);
  }

  function drawDrops() {
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    useProgram(program.drop, {
      ...viewUniforms(), ...volumes, uFalls: Math.round(FALLS_PER_SECOND * scene.duration),
      uPixel: (targets.height / 1440) * Math.sqrt(frame.zoom) * 0.75,
    });
    gl.bindVertexArray(rain.mesh.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.round(rain.count * Math.min(1, frame.rainAmount / RAIN_RANGE[1])));
    gl.disable(gl.BLEND);
  }

  /** Add one jittered sample per pixel. */
  function accumulate() {
    const n = frame.samples++;
    bindTarget(targets.sum);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    useProgram(program.march, {
      ...viewUniforms(), ...volumes, uVoxel: voxel, uSun: SUN_DIR,
      uJitter: [halton(n + 1, 2) - 0.5, halton(n + 1, 3) - 0.5], uSample: n, uFineStep: FINE_STEP * frame.coarseness,
    });
    drawFullscreen();
    gl.disable(gl.BLEND);
  }

  /** Bloom, tone mapping and the optional axes; writes to the canvas. */
  function present() {
    const { bloom, sum, bolt, image } = targets;
    pass(program.combine, image, { uSum: sum, uBolt: bolt, uScale: 1 / frame.samples });
    bloom.forEach((level, i) => pass(program.down, level, { uImage: i ? bloom[i - 1] : image }));
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = bloom.length - 1; i > 0; i--) pass(program.up, bloom[i - 1], { uImage: bloom[i] });
    gl.disable(gl.BLEND);
    if (frame.axes) updateOverlay();
    pass(program.final, { width: targets.width, height: targets.height }, {
      uImage: image, uBloom: bloom[0], uOverlay: overlay, uShowOverlay: frame.axes ? 1 : 0,
      uFrame: Math.round(frame.time * 60),
      uSharpen: SHARPEN * Math.min(1, (frame.samples - 1) / 5), // a single noisy sample is left alone
    });
  }

  function updateOverlay() {
    const { width, height } = targets;
    const key = JSON.stringify([width, height, scene.width, frame.view]);
    if (key === overlay.key) return;
    overlay.key = key;
    drawAxes(overlay.canvas, width, height, frame.view, scene.width);
    gl.bindTexture(gl.TEXTURE_2D, overlay.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, overlay.canvas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    setSampling(gl, gl.TEXTURE_2D, gl.LINEAR, gl.CLAMP_TO_EDGE);
  }

  /** Render one finished frame. Yields to the GPU between samples. */
  async function render(options, samples) {
    begin(options);
    for (let i = 0; i < samples; i++) {
      accumulate();
      if (i % 4 === 3) await gpuIdle();
    }
    present();
    await gpuIdle();
  }

  // -------------------------------------------------------------- plumbing

  function resize(width, height) {
    for (const t of targets ? [targets.sum, targets.bolt, targets.image, ...targets.bloom] : []) gl.deleteTexture(t.texture);
    canvas.width = width;
    canvas.height = height;
    const bloom = [];
    for (let i = 1; i <= BLOOM_LEVELS; i++) {
      bloom.push(createTarget(gl, Math.max(1, width >> i), Math.max(1, height >> i), gl.RGBA16F));
    }
    targets = {
      width, height, bloom,
      sum: createTarget(gl, width, height, gl.RGBA32F),
      bolt: createTarget(gl, width, height, gl.RGBA16F),
      image: createTarget(gl, width, height, gl.RGBA16F),
    };
  }

  function bindTarget({ texture, width, height }) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, texture ? framebuffer : null);
    if (texture) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, width, height);
  }

  function pass(prog, target, uniforms) {
    bindTarget(target);
    useProgram(prog, { ...uniforms, uTarget: [target.width, target.height] });
    drawFullscreen();
  }

  function drawFullscreen() {
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function useProgram({ handle, uniforms }, values) {
    gl.useProgram(handle);
    let unit = 0;
    for (const [name, { location, type }] of uniforms) {
      const value = values[name];
      if (value === undefined) throw new Error(`Missing uniform ${name}`);
      switch (type) {
        case gl.SAMPLER_2D:
        case gl.SAMPLER_3D:
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(type === gl.SAMPLER_3D ? gl.TEXTURE_3D : gl.TEXTURE_2D, value.texture);
          gl.uniform1i(location, unit++);
          break;
        case gl.FLOAT: gl.uniform1f(location, value); break;
        case gl.INT:
        case gl.BOOL: gl.uniform1i(location, value); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(location, value); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(location, value); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(location, value); break;
        default: throw new Error(`Unsupported uniform type for ${name}`);
      }
    }
    gl.activeTexture(gl.TEXTURE0 + 15); // scratch unit for uploads
  }

  /** Resolves once the GPU has finished everything submitted so far. */
  function gpuIdle() {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    return new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel(); // not throttled like setTimeout
      port1.onmessage = () => {
        const status = gl.clientWaitSync(sync, 0, 0);
        if (gl.isContextLost()) reject(new Error('The GPU context was lost. Reload the page to try again.'));
        else if (status === gl.TIMEOUT_EXPIRED) port2.postMessage(0);
        else { gl.deleteSync(sync); port1.close(); resolve(); }
      };
      port2.postMessage(0);
    });
  }

  return {
    bake, begin, accumulate, present, render, gpuIdle,
    get duration() { return scene.duration; },
    get samples() { return frame?.samples ?? 0; },
  };
}

function resolutions({ grid, sun, shrink }, width) {
  const [bottom, top] = glsl.DENSITY_HEIGHTS;
  const smallerLevels = 8 / 7; // each has an eighth of the voxels of the one before
  const largest = Math.cbrt(MAX_VOLUME_BYTES / (width * width * ((top - bottom) / 2) * smallerLevels));
  return {
    grid: Math.floor(Math.min(largest, shrink ? grid * width ** -0.75 : grid) / 32) * 32, // see DENSITY_HEIGHTS
    sun: Math.round(sun / width / 4) * 4,
  };
}

function flashLights(group) {
  const lights = new Float32Array(64);
  group.forEach((lamp, i) => lights.set(lamp.flat(), i * 16));
  return lights;
}

function createBoltMesh(gl, segments) {
  const data = new Float32Array(segments.flatMap((s) => [...s.a, ...s.b, s.gain, s.reach, s.bead, s.main ? 1 : 0]));
  return { ...createInstancedVao(gl, data, [3, 3, 4]), count: segments.length };
}

function createInstancedVao(gl, data, layout) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const stride = layout.reduce((a, b) => a + b) * 4;
  let offset = 0;
  layout.forEach((size, location) => {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
    gl.vertexAttribDivisor(location, 1);
    offset += size * 4;
  });
  gl.bindVertexArray(null);
  return { vao, release: () => { gl.deleteVertexArray(vao); gl.deleteBuffer(buffer); } };
}

function createVolume(gl, { size, format, levels, wrap = gl.CLAMP_TO_EDGE }) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, texture);
  gl.texStorage3D(gl.TEXTURE_3D, levels, format, ...size);
  setSampling(gl, gl.TEXTURE_3D, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR, wrap);
  return { texture, size, levels };
}

function createTarget(gl, width, height, format) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
  setSampling(gl, gl.TEXTURE_2D, gl.LINEAR, gl.CLAMP_TO_EDGE);
  return { texture, width, height };
}

function setSampling(gl, target, minFilter, wrap) {
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, minFilter);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(target, axis, wrap);
}

function createProgram(gl, vertexSource, fragmentSource) {
  const handle = gl.createProgram();
  const shaders = [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]].map(([type, source]) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(handle, shader);
    return shader;
  });
  gl.linkProgram(handle);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
    throw new Error(`Shader error: ${shaders.map((s) => gl.getShaderInfoLog(s)).join('\n')}${gl.getProgramInfoLog(handle)}`);
  }
  const uniforms = new Map();
  for (let i = 0; i < gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS); i++) {
    const { name, type } = gl.getActiveUniform(handle, i);
    uniforms.set(name.replace('[0]', ''), { location: gl.getUniformLocation(handle, name), type });
  }
  return { handle, uniforms };
}

function halton(index, base) {
  let result = 0;
  for (let f = 1 / base; index > 0; index = Math.floor(index / base), f /= base) result += f * (index % base);
  return result;
}
