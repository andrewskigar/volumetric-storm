// GLSL ES 3.00 sources. Volumes cover the box around the storm, which is uWidth times wider than [-1,1] in x and z.
// The density volume leaves out the heights that never contain cloud, to save memory.

const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
precision highp sampler2D;
`;

import { MAX_LAMPS } from './lightning.js';
import { MAX_SHAFTS, RAIN_BASE, WIND } from './rain.js';

export const DENSITY_HEIGHTS = [-0.5625, 0.9375]; // aligned to voxels at every grid size

const BOX = `
uniform float uWidth;
vec3 boxUv(vec3 p) { return vec3(p.x / uWidth, p.y, p.z / uWidth) * 0.5 + 0.5; }
vec3 densityUv(vec3 p) {
  return vec3(p.x / uWidth * 0.5 + 0.5, (p.y - ${DENSITY_HEIGHTS[0]}) / ${(DENSITY_HEIGHTS[1] - DENSITY_HEIGHTS[0]).toFixed(4)}, p.z / uWidth * 0.5 + 0.5);
}
`;

const HASH = `
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash3(ivec3 p) { return vec3(pcg3d(uvec3(p + 32768))) * (1.0 / 4294967295.0); }
const int UNTILED = 65536; // not 0: Direct3D rejects a constant "% 0" even in dead code
ivec3 wrapCell(ivec3 c, int period) { return ((c % period) + period) % period; }

// Gradient noise in about [-1,1], repeating every "period" cells.
float gradientNoise(vec3 p, int period, int seed) {
  vec3 cell = floor(p), f = p - cell;
  ivec3 c = ivec3(cell);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float sum = 0.0;
  for (int i = 0; i < 8; i++) {
    ivec3 o = ivec3(i & 1, (i >> 1) & 1, i >> 2);
    vec3 corner = vec3(o);
    vec3 g = hash3(wrapCell(c + o, period) + seed * 101) * 2.0 - 1.0;
    vec3 w = mix(1.0 - u, u, corner);
    sum += dot(g, f - corner) * w.x * w.y * w.z;
  }
  return sum * 1.2;
}

// Rounded bumps: 1 at a cell's feature point, falling off quadratically.
float billow(vec3 p, int seed) {
  ivec3 c = ivec3(floor(p));
  vec3 f = fract(p);
  float d = 2.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec3 o = ivec3(x, y, z);
    vec3 r = vec3(o) + hash3(c + o + seed * 57) - f;
    d = min(d, dot(r, r));
  }
  return 1.0 - min(d, 1.0);
}
`;

export const FULLSCREEN_VS = `${HEADER}
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// World position of the voxel being filled.
const SLICE_POSITION = `
uniform float uSlice;
uniform vec3 uSize, uLow, uHigh; // voxels along each side, corners of the volume
vec3 slicePosition() { return mix(uLow, uHigh, vec3(gl_FragCoord.xy, uSlice + 0.5) / uSize); }
`;

// ---------------------------------------------------------------- baking

// Tiling noise: rgb = three independent smooth channels, a = finer detail.
export const NOISE_FS = `${HEADER}${HASH}${SLICE_POSITION}
out vec4 color;
void main() {
  vec3 p = slicePosition() * 0.5 + 0.5;
  vec3 n;
  for (int i = 0; i < 3; i++) {
    n[i] = gradientNoise(p * 4.0, 4, i + 1) + 0.5 * gradientNoise(p * 8.0, 8, i + 4) + 0.25 * gradientNoise(p * 16.0, 16, i + 7);
  }
  float fine = gradientNoise(p * 16.0, 16, 11) + 0.5 * gradientNoise(p * 32.0, 32, 12);
  color = vec4(n, fine) * 0.5 + 0.5;
}`;

export const SPHERE_BAND = 0.15;

// Union of spheres, rasterised one z slice at a time with MIN blending.
export const SPHERES_VS = `${HEADER}
layout(location = 0) in vec4 sphere;
uniform float uSlice, uWidth;
uniform vec3 uSize;
flat out vec4 vSphere;
out vec3 vPosition;
void main() {
  float z = ((uSlice + 0.5) / uSize.z * 2.0 - 1.0) * uWidth;
  float r = sphere.w + ${SPHERE_BAND};
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vSphere = sphere;
  vPosition = vec3(sphere.xy + corner * r, z);
  gl_Position = abs(z - sphere.z) < r ? vec4(vPosition.x / uWidth, vPosition.y, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;
export const SPHERES_FS = `${HEADER}
flat in vec4 vSphere;
in vec3 vPosition;
out vec4 color;
void main() { color = vec4(distance(vPosition, vSphere.xyz) - vSphere.w); }`;

export const DENSITY_FS = `${HEADER}${HASH}${BOX}${SLICE_POSITION}
uniform sampler3D uSpheres;
uniform vec3 uNoiseOffset; // from the seed
uniform float uShelfHeight;
uniform bool uAnvil;
out vec4 color;
// Clouds form at one height, so their base is flat, apart from some sagging.
float baseHeight(vec3 p) {
  return -0.355 + 0.05 * gradientNoise(vec3(p.x * 3.1, 0.5, p.z * 3.1) + uNoiseOffset, UNTILED, 61);
}
float spheres(vec3 p) { return max(textureLod(uSpheres, boxUv(p), 0.0).r, (baseHeight(p) - p.y) * 0.9); }
void main() {
  vec3 p = slicePosition();
  vec3 offset = uNoiseOffset;
  float d = spheres(p);
  if (d > 0.13) { color = vec4(0.0); return; }
  if (d < -0.145) { color = vec4(1.0); return; }

  // Torn, fibrous texture on the anvil and in a few patches; tight billows everywhere else.
  float patches = smoothstep(0.15, 0.6, gradientNoise(p * 2.6 + offset, UNTILED, 21));
  float outwards = uAnvil ? 1.4 * length(p.xz) - 0.42 * uWidth : p.x;
  float shelf = smoothstep(0.12, 0.5, outwards / uWidth) * smoothstep(-0.17, -0.03, p.y - uShelfHeight);
  float wispy = clamp(max(shelf, patches * 0.6), 0.0, 1.0);

  vec3 w = p * 6.0 + offset;
  vec3 warp = vec3(gradientNoise(w, UNTILED, 31), gradientNoise(w, UNTILED, 32), gradientNoise(w, UNTILED, 33));
  vec3 q = p + warp * mix(0.042, 0.044, wispy);
  d = spheres(q);

  float bumps = 0.034 * (billow(q * 9.0 + offset, 1) - 0.62)
              + 0.018 * (billow(q * 20.0 + offset, 2) - 0.62)
              + 0.011 * (billow(q * 43.0 + offset, 3) - 0.62)
              + 0.006 * (billow(q * 91.0 + offset, 4) - 0.62)
              + 0.003 * (billow(q * 170.0 + offset, 5) - 0.62);
  d -= bumps * mix(1.0, 0.45, wispy);

  vec3 stretched = q * mix(vec3(1.0), vec3(0.8, 1.2, 1.0), shelf);
  float torn = 0.0, amplitude = 0.55, frequency = 11.0;
  for (int i = 0; i < 5; i++) {
    torn += amplitude * gradientNoise(stretched * frequency + offset, UNTILED, 41 + i);
    amplitude *= 0.68; frequency *= 2.07;
  }
  d += torn * mix(0.056, 0.10, wispy);

  // Density builds up over a shallow shell, and fine turbulence eats into its thin outer part.
  // A deeper shell looks blurred; a hard, uniform boundary reads as smoke or clay.
  float body = clamp(-d / mix(0.032, 0.06, wispy), 0.0, 1.0);
  float erosion = 0.0;
  amplitude = 0.5; frequency = 26.0;
  for (int i = 0; i < 4; i++) {
    erosion += amplitude * gradientNoise(q * frequency + offset, UNTILED, 51 + i);
    amplitude *= 0.6; frequency *= 2.1;
  }
  erosion = clamp(0.5 + 0.9 * erosion, 0.0, 1.0) * mix(0.40, 0.50, wispy);
  body = clamp((body - erosion * (1.0 - body)) / (1.0 - erosion * (1.0 - body)), 0.0, 1.0);
  color = vec4(pow(body, 1.15) * mix(1.0, 0.6, wispy));
}`;

// Optical depth (without the extinction factor) from every voxel towards the sun.
export const SUN_FS = `${HEADER}${BOX}${SLICE_POSITION}
uniform sampler3D uDensity;
uniform vec3 uSun;
uniform float uVoxel;
out vec4 color;
void main() {
  vec3 p = slicePosition();
  float depth = 0.0, stepSize = 0.005;
  for (int i = 0; i < 52; i++) {
    vec3 q = p + uSun * stepSize * 0.5;
    if (any(greaterThan(abs(q), vec3(uWidth, 1.0, uWidth)))) break;
    depth += textureLod(uDensity, densityUv(q), max(0.0, log2(stepSize / uVoxel) - 0.5)).r * stepSize;
    p += uSun * stepSize;
    stepSize *= 1.055;
  }
  color = vec4(depth);
}`;

// r = visibility of the sky, g = visibility in all directions.
export const AMBIENT_FS = `${HEADER}${BOX}${SLICE_POSITION}
uniform sampler3D uDensity;
uniform float uVoxel;
out vec4 color;
void main() {
  vec3 p = slicePosition();
  float sky = 0.0, skyWeight = 0.0, open = 0.0;
  const int COUNT = 32;
  for (int i = 0; i < COUNT; i++) {
    float y = 1.0 - (float(i) + 0.5) * 2.0 / float(COUNT);
    float a = float(i) * 2.39996323;
    vec3 dir = vec3(cos(a) * sqrt(1.0 - y * y), y, sin(a) * sqrt(1.0 - y * y));
    float t = 0.006, depth = 0.0, stepSize = 0.012;
    for (int j = 0; j < 9; j++) {
      depth += textureLod(uDensity, densityUv(p + dir * (t + stepSize * 0.5)), log2(stepSize / uVoxel)).r * stepSize;
      t += stepSize; stepSize *= 1.4;
    }
    float visible = exp(-depth * 11.0);
    float w = smoothstep(-0.3, 1.0, y);
    sky += visible * w; skyWeight += w; open += visible;
  }
  color = vec4(sky / skyWeight, open / float(COUNT), 0.0, 1.0);
}`;

// Light arriving from up to four lamps (one per colour channel), each made of four point lights.
export const FLASH_FS = `${HEADER}${BOX}${SLICE_POSITION}
uniform sampler3D uDensity;
uniform float uVoxel;
uniform vec4 uLights[16];
out vec4 color;
void main() {
  vec3 p = slicePosition();
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    vec4 light = uLights[i];
    if (light.w == 0.0) continue;
    vec3 delta = light.xyz - p;
    float len = length(delta), stepSize = len / 28.0, depth = 0.0;
    float lod = max(1.0, log2(stepSize / uVoxel));
    for (int j = 0; j < 28; j++) {
      depth += textureLod(uDensity, densityUv(p + delta * (float(j) + 0.5) / 28.0), lod).r;
    }
    depth *= stepSize;
    // Three attenuation rates stand in for successive orders of scattering.
    float through = 0.45 * exp(-depth * 16.0) + 0.37 * exp(-depth * 5.5) + 0.18 * exp(-depth * 1.6);
    sum[i / 4] += light.w * through / (len * len + 0.075) * exp(-len * 0.7);
  }
  color = sum;
}`;

// ---------------------------------------------------------------- frame

// Slow churn: volumes are looked up at a displaced position. The tiling noise slides by a whole
// number of periods per loop, so the end of the video meets its start.
const CHURN = `
uniform sampler3D uNoise;
uniform vec3 uSlowDrift, uQuickDrift;
vec3 churn(vec3 p) {
  vec3 slow = textureLod(uNoise, p * 0.45 + uSlowDrift, 0.0).rgb - 0.5;
  vec3 quick = textureLod(uNoise, p * 1.3 + uQuickDrift, 0.0).gbr - 0.5;
  return p + slow * 0.055 + quick * 0.014;
}
`;

export const FLASH_VOLUMES = MAX_LAMPS / 4;
const eachFlashVolume = (line) => Array.from({ length: FLASH_VOLUMES }, (_, i) => line(i)).join('\n');

// Once per frame: the light of all lamps at their brightness of the moment, added up. Looking up one volume along the
// view rays is much faster than looking up one per group of lamps.
export const FLASH_MIX_FS = `${HEADER}
${eachFlashVolume((i) => `uniform sampler3D uFlash${i};`)}
uniform vec4 uFlashGain[${FLASH_VOLUMES}];
uniform float uSlice;
out vec4 color;
void main() {
  ivec3 voxel = ivec3(gl_FragCoord.xy, uSlice);
  float flash = 0.0;
  ${eachFlashVolume((i) => `if (uFlashGain[${i}] != vec4(0.0)) flash += dot(texelFetch(uFlash${i}, voxel, 0), uFlashGain[${i}]);`)}
  color = vec4(flash);
}`;

const FLASH = `
uniform sampler3D uFlash;
const vec3 FLASH_COLOR = vec3(0.53, 0.68, 1.0) * 0.22;
float flashAt(vec3 uvw) { return textureLod(uFlash, uvw, 0.0).r; }
`;

// Rain leaves the cloud at this height and hits the ground at -1. The wind is stronger higher up and drops lag behind
// it, so the shafts lean.
const RAIN = `
const float RAIN_BASE = ${RAIN_BASE};
uniform float uRainAmount;
uniform vec4 uShafts[${MAX_SHAFTS}]; // x, z, radius, strength
vec2 windDrift(float y) { float drop = max(0.0, RAIN_BASE - y); return vec2(${WIND}) * drop * (1.35 - 0.8 * drop); }
// Strength of rain (x) and spray (y) at a point below the cloud. uneven shifts the edges of the shafts.
vec2 shaftsAt(vec3 p, float uneven) {
  vec2 q = p.xz - windDrift(p.y);
  float foot = smoothstep(-0.72, -1.0, p.y); // where it hits the ground, the falling air pushes it outwards
  vec2 sum = vec2(0.0);
  for (int i = 0; i < ${MAX_SHAFTS}; i++) {
    vec4 shaft = uShafts[i];
    if (shaft.w == 0.0) break;
    float d = length(q - shaft.xy) / shaft.z + uneven;
    sum += shaft.w * (1.0 - vec2(smoothstep(0.15, 1.05 + 0.5 * foot * foot, d), smoothstep(0.3, 2.1, d)));
  }
  return sum;
}
const float RAIN_EXTINCTION = 4.6;
`;

export const MARCH_FS = `${HEADER}${CHURN}${BOX}${FLASH}${RAIN}
uniform sampler3D uSpheres, uDensity, uSunDepth, uAmbient;
uniform vec3 uRight, uUp, uToCamera, uSun;
uniform vec2 uResolution, uJitter;
uniform float uHalfHeight, uOffset, uVoxel, uFineStep, uRainFall, uRainSurge, uWispDrift;
uniform int uSample;
out vec4 color;

const float EXTINCTION = 80.0;
const float CLEAR_LEVEL = 2.0;
const vec3 SUN_COLOR = vec3(1.0, 0.975, 0.93) * 2.0;
const vec3 SKY_COLOR = vec3(0.30, 0.41, 0.60) * 0.072;
const vec3 RAIN_COLOR = vec3(0.34, 0.42, 0.55) * 0.13; // daylight from all around, below the cloud

float phase(float c, float g) { return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) * 0.25; }

float rainDensity(vec3 p) {
  float below = smoothstep(-0.26, -0.42, p.y);
  if (below <= 0.0 || uRainAmount == 0.0) return 0.0;
  vec2 q = p.xz - windDrift(p.y);
  float broad = textureLod(uNoise, vec3(q * 0.9, p.y * 0.5 + uRainSurge), 0.0).r - 0.5; // surges on their way down
  vec2 shafts = shaftsAt(p, broad * 0.9);
  float rain = 0.0;
  if (shafts.x > 0.0) {
    float curtain = textureLod(uNoise, vec3(q * 2.3, 0.71), 0.0).g;
    float falling = textureLod(uNoise, vec3(q.x * 5.0, p.y * 0.30 + uRainFall, q.y * 5.0), 0.0).a;
    rain = shafts.x * (0.25 + 1.5 * smoothstep(0.36, 0.66, curtain)) * (0.35 + 1.3 * falling);
  }
  // Spray and mist lie on the ground around the shafts.
  float height = p.y + 1.0;
  float wisps = textureLod(uNoise, vec3(p.x * 0.8 + uWispDrift, p.y * 2.4, p.z * 0.8), 0.0).b;
  float mist = shafts.y * smoothstep(0.35, 0.7, wisps) * exp(-height / 0.055);
  float edge = smoothstep(0.98, 0.8, max(abs(p.x), abs(p.z)) / uWidth);
  return below * edge * (rain * RAIN_EXTINCTION + mist * 4.5) * uRainAmount;
}

float dither(vec2 pixel) { return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715)))); }

void main() {
  vec2 screen = (gl_FragCoord.xy + uJitter - 0.5 * uResolution) / (0.5 * uResolution.y) * uHalfHeight;
  vec3 dir = -uToCamera;
  vec3 origin = uRight * screen.x + uUp * (screen.y - uOffset) + uToCamera * 3.0;

  float side = 0.98 * uWidth;
  vec3 lo = (vec3(-side, -1.0, -side) - origin) / dir, hi = (vec3(side, ${DENSITY_HEIGHTS[1]}, side) - origin) / dir;
  vec3 near3 = min(lo, hi), far3 = max(lo, hi);
  float t = max(max(near3.x, near3.y), near3.z), end = min(min(far3.x, far3.y), far3.z);
  if (t >= end) { color = vec4(0.0); return; }

  float jitter = fract(dither(floor(gl_FragCoord.xy)) + float(uSample) * 0.61803399);
  float fine = uFineStep;
  float c = dot(dir, uSun);
  vec3 phases = vec3(mix(phase(c, 0.55), phase(c, -0.2), 0.6), phase(c, 0.2), 0.25)
              * (1.0 - 0.36 * smoothstep(-0.1, 0.75, -c)); // the side facing the sun looks flatter and darker

  vec3 light = vec3(0.0);
  float through = 1.0;
  t += jitter * uFineStep * 2.0; // neighbouring rays stay close together, which the GPU cache likes
  bool wasWet = false;
  for (int i = 0; i < 600; i++) {
    if (t >= end || through < 0.006) break;
    vec3 p = origin + dir * t;
    float gap = textureLod(uSpheres, boxUv(p), 0.0).r - 0.10;
    bool wet = p.y < -0.28;
    bool entering = wet && !wasWet;
    wasWet = wet;
    float stepSize = gap > fine ? gap : fine * mix(1.0, 2.2, 1.0 - through);
    if (gap > fine && wet) stepSize = min(stepSize, 0.028 * (entering ? jitter : 1.0)); // spreads the long steps evenly

    vec3 q = p;
    float density = 0.0;
    bool clear = false; // no cloud nearby, which a coarse level of the density shows without touching the full one
    if (gap <= fine) {
      q = churn(p);
      clear = textureLod(uDensity, densityUv(q), CLEAR_LEVEL).r == 0.0;
      if (!clear) density = textureLod(uDensity, densityUv(q), 0.0).r * EXTINCTION;
    }
    float rain = wet ? rainDensity(p) : 0.0;
    float extinction = density + rain;
    if (gap <= fine && density < 0.002) stepSize *= 2.0; // between the billows
    if (clear) stepSize = max(stepSize, uVoxel * 0.45 * exp2(CLEAR_LEVEL));
    stepSize = min(stepSize, end - t + 1e-5);

    if (extinction > 0.002) {
      vec3 uvw = boxUv(q);
      float sunDepth = textureLod(uSunDepth, uvw, 0.0).r * EXTINCTION;
      vec2 ambient = textureLod(uAmbient, uvw, 0.0).rg;
      vec3 orders = vec3(1.0, 0.55, 0.26) * exp(-sunDepth * vec3(0.8, 0.24, 0.07));
      // Haze: direct light weakens and cools towards the base of the storm.
      float height = smoothstep(-0.45, 0.55, p.y);
      vec3 sun = SUN_COLOR * mix(vec3(0.16, 0.18, 0.21), vec3(1.0), height * height) * dot(orders, phases);
      vec3 sky = SKY_COLOR * (ambient.r * 1.25 + ambient.g * 0.45 + 0.05) * mix(0.8, 1.15, smoothstep(-0.5, 0.6, p.y));
      float flash = flashAt(uvw);
      // Strikes light the storm from inside: crevices glow, the bulges in front of them stay darker.
      float crevice = 0.4 + 1.9 * pow(1.0 - ambient.g, 3.0);
      vec3 inCloud = sun + sky + FLASH_COLOR * flash * crevice;
      vec3 inRain = sun * 1.2 + RAIN_COLOR + FLASH_COLOR * flash * 0.75;
      vec3 source = (inCloud * density + inRain * rain) / extinction;
      float absorbed = 1.0 - exp(-extinction * stepSize);
      light += through * absorbed * source;
      through *= 1.0 - absorbed;
    }
    t += stepSize;
  }
  color = vec4(light, 1.0 - through);
}`;

// One instanced quad per bolt segment, dimmed by whatever cloud and rain lie in front of it.
export const BOLT_VS = `${HEADER}${CHURN}${BOX}${RAIN}
layout(location = 0) in vec3 a;
layout(location = 1) in vec3 b;
layout(location = 2) in vec4 style; // gain, reach, bead, 1 for the main channel
uniform sampler3D uDensity;
uniform vec3 uRight, uUp, uToCamera;
uniform vec2 uResolution;
uniform float uHalfHeight, uOffset, uLeader, uChannel, uBranches, uBeads, uPixel;
out vec2 vPosition;
flat out float vLength, vWidth, vGlow, vStrength;
out float vGain;
vec2 toPixels(vec3 p) { return vec2(dot(p, uRight), dot(p, uUp) + uOffset) / uHalfHeight * 0.5 * uResolution.y; }
float visibility(vec3 p) {
  float depth = 0.0;
  for (int i = 0; i < 160 && depth < 0.2; i++) { // far enough to cross the whole cloud
    vec3 q = churn(p + uToCamera * (float(i) + 0.5) * 0.02);
    depth += textureLod(uDensity, densityUv(q), 1.0).r * 0.02;
  }
  float rain = 0.0;
  for (int i = 0; i < 16; i++) {
    vec3 q = p + uToCamera * (float(i) + 0.5) * 0.06;
    if (q.y > RAIN_BASE) break;
    rain += shaftsAt(q, 0.0).x * 0.06;
  }
  return exp(-depth * 40.0 - rain * RAIN_EXTINCTION * 0.35 * uRainAmount); // rain scatters light forwards, so it dims less than it hides
}
void main() {
  vec2 pa = toPixels(a), pb = toPixels(b);
  vec2 along = pb - pa;
  vLength = max(length(along), 1e-4);
  along /= vLength;
  vec2 side = vec2(-along.y, along.x);
  vWidth = max(uPixel, 0.8);
  vGlow = mix(8.0, 45.0, style.x * style.x); // radius of the glow, in line widths
  float pad = vWidth * vGlow;
  float end = float(gl_VertexID & 1);
  vPosition = vec2(mix(-pad, vLength + pad, end), (float(gl_VertexID >> 1) * 2.0 - 1.0) * pad);
  // The leader is faint, equally so in all branches, and brightest at its tips. Then the strokes take over.
  float leader = step(style.y, uLeader) * step(0.001, uLeader) * (0.05 + 0.35 * exp((style.y - uLeader) * 22.0));
  float stroke = mix(uBranches, uChannel, style.w) * exp(-uBeads * 3.0 * style.z);
  vStrength = max(stroke, leader / max(style.x, 0.05));
  vGain = style.x * visibility(end < 0.5 ? a : b);
  gl_Position = vec4((pa + along * vPosition.x + side * vPosition.y) / (0.5 * uResolution), 0.0, 1.0);
}`;
export const BOLT_FS = `${HEADER}
in vec2 vPosition;
flat in float vLength, vWidth, vGlow, vStrength;
in float vGain;
out vec4 color;
void main() {
  float d = length(vec2(vPosition.x - clamp(vPosition.x, 0.0, vLength), vPosition.y)) / vWidth;
  // A crisp disc profile: apparent thickness must not depend on brightness.
  float core = 1.0 - smoothstep(0.55, 1.45, d);
  float halo = max(exp(-d * 0.8) * 0.06, 0.022 * pow(max(0.0, 1.0 - d / vGlow), 3.0));
  color = vec4((mix(vec3(0.42, 0.58, 1.0), vec3(0.88, 0.93, 1.0), smoothstep(0.0, 0.6, vGain)) * core + vec3(0.36, 0.54, 1.0) * halo) * vGain * vStrength, 1.0);
}`;

// One instanced quad per raindrop, drawn as the streak that it leaves on a photograph.
export const DROP_VS = `${HEADER}${HASH}${BOX}${FLASH}${RAIN}
layout(location = 0) in vec4 drop; // x, z, phase, variation
uniform sampler3D uDensity;
uniform vec3 uRight, uUp, uToCamera;
uniform vec2 uResolution;
uniform float uHalfHeight, uOffset, uPixel, uDropFall, uFalls;
out vec2 vPosition;
flat out float vLength, vWidth;
flat out vec3 vColor;
const float STREAK = 0.055;
vec2 toPixels(vec3 p) { return vec2(dot(p, uRight), dot(p, uUp) + uOffset) / uHalfHeight * 0.5 * uResolution.y; }
void main() {
  // Every drop falls a whole number of times per video, each time from a slightly different place.
  float falls = max(1.0, round(uFalls * mix(0.8, 1.25, drop.w)));
  float progress = drop.z + falls * uDropFall;
  float turn = mod(floor(progress + 1e-4), falls), fall = fract(progress);
  vec2 start = drop.xy + (hash3(ivec3(gl_InstanceID, int(turn), 5)).xy - 0.5) * 0.12;
  float top = RAIN_BASE + 0.08;
  float y = mix(top, -1.0 + STREAK, fall);
  vec3 a = vec3(start + windDrift(y), y).xzy, b = vec3(start + windDrift(y - STREAK), y - STREAK).xzy;

  float depth = 0.0;
  for (int i = 0; i < 32; i++) depth += textureLod(uDensity, densityUv(a + uToCamera * (float(i) + 0.5) * 0.05), 3.0).r * 0.05;
  float visible = exp(-depth * 40.0) * smoothstep(0.0, 0.12, fall);

  vec2 pa = toPixels(a), pb = toPixels(b);
  vec2 along = pb - pa;
  vLength = max(length(along), 1e-4);
  along /= vLength;
  vWidth = max(uPixel, 0.6);
  float thin = uPixel / vWidth; // small pictures: fainter instead of thinner
  vColor = (vec3(0.5, 0.62, 0.85) * 0.04 + FLASH_COLOR * flashAt(boxUv(a)) * 0.9) * visible * thin * (0.3 + 0.7 * fract(drop.w * 7.0)) * min(uRainAmount, 1.0);
  float pad = vWidth * 1.5;
  vPosition = vec2(mix(-pad, vLength + pad, float(gl_VertexID & 1)), (float(gl_VertexID >> 1) * 2.0 - 1.0) * pad);
  gl_Position = vec4((pa + along * vPosition.x + vec2(-along.y, along.x) * vPosition.y) / (0.5 * uResolution), 0.0, 1.0);
}`;
export const DROP_FS = `${HEADER}
in vec2 vPosition;
flat in float vLength, vWidth;
flat in vec3 vColor;
out vec4 color;
void main() {
  float s = clamp(vPosition.x / vLength, 0.0, 1.0);
  color = vec4(vColor * (1.0 - smoothstep(0.3, 1.3, abs(vPosition.y) / vWidth)) * 4.0 * s * (1.0 - s), 1.0);
}`;

// ---------------------------------------------------------------- post

export const COMBINE_FS = `${HEADER}
uniform sampler2D uSum, uBolt;
uniform float uScale;
out vec4 color;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  color = vec4(texelFetch(uSum, p, 0).rgb * uScale + texelFetch(uBolt, p, 0).rgb, 1.0);
}`;

export const DOWN_FS = `${HEADER}
uniform sampler2D uImage;
uniform vec2 uTarget;
out vec4 color;
void main() {
  vec2 uv = gl_FragCoord.xy / uTarget, px = 1.0 / vec2(textureSize(uImage, 0));
  vec3 sum = texture(uImage, uv).rgb * 4.0;
  for (int i = 0; i < 4; i++) sum += texture(uImage, uv + (vec2(i & 1, i >> 1) * 2.0 - 1.0) * px).rgb;
  color = vec4(min(sum / 8.0, 24.0), 1.0);
}`;

export const UP_FS = `${HEADER}
uniform sampler2D uImage;
uniform vec2 uTarget;
out vec4 color;
void main() {
  vec2 uv = gl_FragCoord.xy / uTarget, px = 1.0 / vec2(textureSize(uImage, 0));
  vec3 sum = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    sum += texture(uImage, uv + vec2(x, y) * px).rgb * float((2 - abs(x)) * (2 - abs(y)));
  }
  color = vec4(sum / 16.0 * 0.72, 1.0);
}`;

export const FINAL_FS = `${HEADER}${HASH}
uniform sampler2D uImage, uBloom, uOverlay;
uniform vec2 uTarget;
uniform float uSharpen;
uniform bool uShowOverlay;
uniform int uFrame;
out vec4 color;
vec3 toneMapped(vec2 uv) {
  vec3 c = texture(uImage, uv).rgb + texture(uBloom, uv).rgb * 0.03;
  c = 1.0 - exp(-c * 1.15);
  c = pow(c, vec3(1.0 / 2.2));
  return mix(c, c * c * (3.0 - 2.0 * c), 0.35);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uTarget;
  vec3 c = toneMapped(uv);
  // Unsharp mask on brightness. The limit keeps dark rims from forming around the lightning.
  vec2 reach = vec2(max(1.0, uTarget.y / 1440.0)) / uTarget;
  vec3 around = vec3(0.0);
  for (int i = 0; i < 8; i++) around += toneMapped(uv + reach * 1.4 * vec2(cos(float(i) * 0.7854), sin(float(i) * 0.7854)));
  float detail = dot(c - around / 8.0, vec3(0.2126, 0.7152, 0.0722));
  c = max(c * (1.0 + clamp(detail * uSharpen, -0.04, 0.04) / max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.05)), 0.0);
  if (uShowOverlay) {
    vec4 line = texture(uOverlay, vec2(uv.x, 1.0 - uv.y));
    c = c * (1.0 - line.a) + line.rgb;
  }
  // Triangular dither hides 8-bit banding in the dark gradients; pure black stays black.
  vec3 r = hash3(ivec3(gl_FragCoord.xy, uFrame)) - hash3(ivec3(gl_FragCoord.xy, uFrame + 7919));
  color = vec4(c + r / 255.0 * step(0.002, max(c.r, max(c.g, c.b))), 1.0);
}`;
