// WebGL2 volumetric renderer. bake() fills the 3D textures once; begin()/accumulate()/present()
// then produce any frame, progressively refined by the number of accumulated samples.

import * as glsl from './shaders.js';
import { SUN_DIR, cloudShape, createScene } from './storm.js';
import { drawAxes } from './axes.js';

const BLOOM_LEVELS = 7;
// Voxels along each side of the cloud. Exports use the finer grid; playback needs the faster one.
export const PREVIEW_GRID = 640;
export const EXPORT_GRID = 1024;
const SUN_SIZE = 448;
const FINE_STEP = 0.0036; // distance between samples inside the cloud
const SHARPEN = 0.9;
const NOISE_SIZE = 128;
const SPHERES_SIZE = 256;
const AMBIENT_SIZE = 128;
const FLASH_SIZE = 144;

export function createRenderer(canvas, scene = createScene()) {
  const { duration, strikes } = scene;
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
    march: createProgram(gl, glsl.FULLSCREEN_VS, glsl.MARCH_FS),
    bolt: createProgram(gl, glsl.BOLT_VS, glsl.BOLT_FS),
    combine: createProgram(gl, glsl.FULLSCREEN_VS, glsl.COMBINE_FS),
    down: createProgram(gl, glsl.FULLSCREEN_VS, glsl.DOWN_FS),
    up: createProgram(gl, glsl.FULLSCREEN_VS, glsl.UP_FS),
    final: createProgram(gl, glsl.FULLSCREEN_VS, glsl.FINAL_FS),
  };
  const framebuffer = gl.createFramebuffer();
  const emptyVao = gl.createVertexArray();
  const boltMeshes = strikes.map((s) => (s.segments.length ? createBoltMesh(gl, s.segments) : null));
  const overlay = { canvas: new OffscreenCanvas(1, 1), texture: gl.createTexture(), key: '' };

  let volumes = null;
  let targets = null;
  let frame = null;

  // -------------------------------------------------------------- baking

  /** Fill all volumes. Work is split into slices so the page (and GPU watchdog) stays happy. */
  async function bake(seed, { grid = PREVIEW_GRID, onProgress = () => {} } = {}) {
    const voxel = 2 / grid;
    const { spheres, shelfHeight, noiseOffset } = cloudShape(seed);
    const sphereVao = createInstancedVao(gl, spheres, [4]);
    volumes ??= {
      uNoise: createVolume(gl, NOISE_SIZE, gl.RGBA8, 1, gl.REPEAT),
      uSpheres: createVolume(gl, SPHERES_SIZE, gl.R16F),
      uDensity: createVolume(gl, grid, gl.R8, 5),
      uSunDepth: createVolume(gl, SUN_SIZE, gl.R16F),
      uAmbient: createVolume(gl, AMBIENT_SIZE, gl.RG8),
      uFlash0: createVolume(gl, FLASH_SIZE, gl.RGBA16F),
      uFlash1: createVolume(gl, FLASH_SIZE, gl.RGBA16F),
      uFlash2: createVolume(gl, FLASH_SIZE, gl.RGBA16F),
      uFlash3: createVolume(gl, FLASH_SIZE, gl.RGBA16F),
    };
    if (volumes.uDensity.size !== grid) {
      gl.deleteTexture(volumes.uDensity.texture);
      volumes.uDensity = createVolume(gl, grid, gl.R8, 5);
    }
    const { uNoise, uSpheres, uDensity, uSunDepth, uAmbient } = volumes;
    const flashes = [0, 1, 2, 3].map((i) => ({
      volume: volumes[`uFlash${i}`],
      uniforms: { uDensity, uVoxel: voxel, uLights: flashLights(strikes.slice(i * 4, i * 4 + 4)) },
    }));
    const steps = [
      ['Noise', uNoise, program.noise, {}],
      ['Cloud shape', uSpheres, program.spheres, {}, () => {
        gl.clearColor(glsl.SPHERE_BAND, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.MIN);
        gl.bindVertexArray(sphereVao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, spheres.length / 4);
        gl.disable(gl.BLEND);
      }],
      ['Cloud detail', uDensity, program.density, { uSpheres, uShelfHeight: shelfHeight, uNoiseOffset: noiseOffset }],
      ['Sunlight', uSunDepth, program.sun, { uDensity, uSun: SUN_DIR, uVoxel: voxel }],
      ['Sky light', uAmbient, program.ambient, { uDensity, uVoxel: voxel }],
      ...flashes.map(({ volume, uniforms }) => ['Lightning', volume, program.flash, uniforms]),
    ];
    for (const [index, [label, volume, prog, uniforms, draw = drawFullscreen]] of steps.entries()) {
      for (let slice = 0; slice < volume.size; slice++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, volume.texture, 0, slice);
        gl.viewport(0, 0, volume.size, volume.size);
        useProgram(prog, { ...uniforms, uSlice: slice, uSize: volume.size });
        draw();
        if (slice % 8 === 7) {
          await gpuIdle();
          onProgress((index + slice / volume.size) / steps.length, label);
        }
      }
      if (volume.levels > 1) {
        gl.bindTexture(gl.TEXTURE_3D, volume.texture);
        gl.generateMipmap(gl.TEXTURE_3D);
      }
    }
    gl.deleteVertexArray(sphereVao);
    onProgress(1, 'Ready');
    const error = gl.getError();
    if (error) throw new Error(`Building the storm failed (WebGL error ${error}); the GPU may be out of memory.`);
  }

  // -------------------------------------------------------------- frames

  /** Start a new frame. Follow with accumulate() one or more times, then present(). */
  function begin({ time, width, height, zoom = 1, axes = false, coarseness = 1 }) {
    if (targets?.width !== width || targets?.height !== height) resize(width, height);
    const wrapped = ((time % duration) + duration) % duration;
    frame = {
      time: wrapped, axes, zoom, coarseness, samples: 0,
      view: scene.camera(wrapped, zoom),
      states: strikes.map((s) => scene.strikeState(s, wrapped)),
    };
    bindTarget(targets.sum);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    drawBolts();
  }

  function viewUniforms() {
    const { view, time } = frame;
    return {
      uRight: view.right, uUp: view.up, uToCamera: view.toCamera, uHalfHeight: view.halfHeight,
      uResolution: [targets.width, targets.height], uNoise: volumes.uNoise,
      ...scene.motion(time),
    };
  }

  function drawBolts() {
    bindTarget(targets.bolt);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX); // overlapping joints must not add up
    frame.boltGain = 0;
    boltMeshes.forEach((mesh, i) => {
      const { bolt, reach } = frame.states[i];
      if (!mesh || bolt < 0.004) return;
      frame.boltGain = Math.max(frame.boltGain, bolt * 11);
      useProgram(program.bolt, {
        ...viewUniforms(), uDensity: volumes.uDensity, uReach: reach,
        uPixel: (targets.height / 1440) * Math.sqrt(frame.zoom) * 1.15,
      });
      gl.bindVertexArray(mesh.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, mesh.count);
    });
    gl.disable(gl.BLEND);
  }

  /** Add one jittered sample per pixel. */
  function accumulate() {
    const n = frame.samples++;
    const gains = new Float32Array(16);
    frame.states.forEach((s, i) => { gains[i] = s.glow; });
    bindTarget(targets.sum);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    useProgram(program.march, {
      ...viewUniforms(), ...volumes, uSun: SUN_DIR, uFlashGain: gains,
      uJitter: [halton(n + 1, 2) - 0.5, halton(n + 1, 3) - 0.5], uSample: n, uFineStep: FINE_STEP * frame.coarseness,
    });
    drawFullscreen();
    gl.disable(gl.BLEND);
  }

  /** Bloom, tone mapping and the optional axes; writes to the canvas. */
  function present() {
    const { bloom, sum, bolt, image } = targets;
    pass(program.combine, image, { uSum: sum, uBolt: bolt, uScale: 1 / frame.samples, uBoltGain: frame.boltGain });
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
    const key = [width, height, frame.time, frame.zoom].join();
    if (key === overlay.key) return;
    overlay.key = key;
    drawAxes(overlay.canvas, width, height, frame.view);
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

  return { duration, bake, begin, accumulate, present, render, gpuIdle, get samples() { return frame?.samples ?? 0; } };
}

function flashLights(group) {
  const lights = new Float32Array(64);
  group.forEach((s, i) => lights.set(s.lights.flat(), i * 16));
  return lights;
}

function createBoltMesh(gl, segments) {
  const data = new Float32Array(segments.flatMap((s) => [...s.a, ...s.b, s.gain, s.reach]));
  return { vao: createInstancedVao(gl, data, [3, 3, 2]), count: segments.length };
}

function createInstancedVao(gl, data, layout) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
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
  return vao;
}

function createVolume(gl, size, format, levels = 1, wrap = gl.CLAMP_TO_EDGE) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, texture);
  gl.texStorage3D(gl.TEXTURE_3D, levels, format, size, size, size);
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
