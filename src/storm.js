// Deterministic description of the storm: cloud geometry, lightning timeline, camera.
// Everything here is a pure function of a seed and the time, so any frame can be reproduced exactly.
// World space is the box [-1,1]^3, y up.

const ORBIT = 20; // seconds for one turn around the cloud, which is also the length of the full video
export const SUN_DIR = normalize([-0.46, 0.86, -0.12]);

const TAU = Math.PI * 2;
const CAMERA_ELEVATION = 0.342; // radians, ~19.6 degrees
const CAMERA_START_AZIMUTH = Math.PI / 4;
export const LOOP_RANGE = [3, 15]; // seconds
const LOOP_SWAY = 0.16; // radians to either side
const HALF_VIEW_HEIGHT = 1.494; // world units from screen centre to top edge at zoom 1

const orbitAzimuth = (time) => CAMERA_START_AZIMUTH + (TAU * time) / ORBIT;

/**
 * Everything that changes over time. Each motion ends exactly where it began, so the video loops.
 * Without options the camera circles the storm once. With `loop` (whole seconds, see LOOP_RANGE) it sways
 * around the direction that the full video shows at `view` seconds, and a shorter lightning schedule is used.
 */
export function createScene({ loop, view = 5.1 } = {}) {
  const duration = loop ?? ORBIT;
  const azimuthAt = loop
    ? (time) => orbitAzimuth(view) + LOOP_SWAY * Math.sin((TAU * time) / loop)
    : orbitAzimuth;
  return {
    duration,
    strikes: createStrikes(loop ? loopSchedule(loop) : STRIKES, azimuthAt),
    camera: (time, zoom) => camera(azimuthAt(time), zoom),
    strikeState: (strike, time) => strikeState(strike, time, duration),
    motion: loop ? (time) => loopMotion(time, loop) : orbitMotion,
  };
}

// Offsets into the tiling noise. The full video slides by whole periods of the noise...
function orbitMotion(time) {
  const phase = time / ORBIT;
  return { uSlowDrift: [0, -phase, 0], uQuickDrift: [phase, -2 * phase, 0], uRainFall: 9 * phase, uWispDrift: phase };
}

// ...which would look rushed in a few seconds, so short loops drift in a circle at the same speed.
function loopMotion(time, loop) {
  const angle = (TAU * time) / loop;
  const radius = loop / ORBIT / TAU;
  const [x, y] = [radius * Math.cos(angle), radius * Math.sin(angle)];
  return {
    uSlowDrift: [x, y, 0], uQuickDrift: [2.2 * y, 2.2 * x, 0],
    uRainFall: (Math.max(1, Math.round((9 * loop) / ORBIT)) * time) / loop, uWispDrift: y,
  };
}

function camera(azimuth, zoom = 1) {
  const [sa, ca] = [Math.sin(azimuth), Math.cos(azimuth)];
  const [se, ce] = [Math.sin(CAMERA_ELEVATION), Math.cos(CAMERA_ELEVATION)];
  return {
    azimuth,
    toCamera: [sa * ce, se, ca * ce],
    right: [ca, 0, -sa],
    up: [-sa * se, ce, -ca * se],
    halfHeight: HALF_VIEW_HEIGHT / zoom,
  };
}

// ---------------------------------------------------------------- cloud spheres

export const DEFAULT_SEED = 8;

/**
 * Everything about the cloud that depends on the seed:
 * spheres (Float32Array of x, y, z, radius), shelfHeight, and an offset into the detail noise.
 */
export function cloudShape(seed = DEFAULT_SEED) {
  const rnd = random(Math.imul(seed, 7919) + 1);
  const between = (lo, hi) => lo + (hi - lo) * rnd();

  // Overall character first, so that seeds differ in silhouette and not just in detail.
  const width = between(0.88, 1.06);
  const towerHeight = between(0.84, 1.1);
  const towerWidth = between(0.8, 1.2);
  const lean = [between(-0.16, 0.1), between(-0.13, 0.13)];
  const shelfHeight = between(0.34, 0.47) * towerHeight;
  const shelfLength = between(0.5, 0.82);
  const shelfWidth = between(0.26, 0.42);
  const noiseOffset = [0, 1, 2].map(() => Math.floor(between(-40, 40)));

  const extent = (y) => {
    const tower = smoothstep(-0.05, 0.25, y);
    return profile(y > 0 ? y / towerHeight : y) * (width + (towerWidth - width) * tower);
  };
  const axis = (y) => lean.map((l) => l * Math.max(0, y + 0.1));

  // Solid core so that no holes open up in the middle.
  const parents = [[-0.2, 0.3], [0.0, 0.29], [0.2, 0.25], [0.4, 0.2], [0.54, 0.16]].map(([y, r]) => {
    const height = y > 0 ? y * towerHeight : y;
    const [cx, cz] = axis(height);
    return [cx, height, cz, Math.min(r, extent(height) * 0.8)];
  });
  for (let i = 0; i < 95; i++) {
    const level = -0.34 + 0.98 * Math.pow(rnd(), 1.75);
    const y = level > 0 ? level * towerHeight : level;
    const limit = extent(y);
    const [cx, cz] = axis(y);
    const r = Math.min(limit * 0.6, 0.085 + 0.12 * rnd() * (y < 0.1 ? 1 : 0.75), y + 0.5);
    const angle = rnd() * TAU;
    const distance = (limit - r) * Math.pow(rnd(), 0.35) * (0.88 + 0.24 * rnd());
    parents.push([cx + Math.cos(angle) * distance, y, cz + Math.sin(angle) * distance, r]);
  }

  // Anvil: a thin shelf blown towards +X near the top of the tower.
  const shelf = [];
  const [shelfX, shelfZ] = axis(shelfHeight);
  for (let i = 0; i < 110; i++) {
    const along = Math.pow(rnd(), 0.8);
    const spread = shelfWidth * (1 - 0.7 * along);
    const r = (0.115 - 0.075 * along) * (0.7 + 0.6 * rnd());
    shelf.push([
      shelfX + 0.04 + (shelfLength - shelfX) * along,
      shelfHeight + 0.1 * along + 0.07 * (rnd() - 0.5),
      shelfZ + (rnd() * 2 - 1) * spread, r,
    ]);
  }

  // Loose puffs hovering next to the main body.
  const puffs = [];
  for (let i = 0; i < 6; i++) {
    const y = between(-0.3, 0.25);
    const angle = rnd() * TAU;
    const distance = Math.min(0.86, extent(y) + between(0.03, 0.1));
    puffs.push([Math.cos(angle) * distance, y, Math.sin(angle) * distance, between(0.03, 0.06)]);
  }

  const level0 = [...parents, ...shelf, ...puffs];
  const level1 = level0.flatMap((s) => children(s, s[3] > 0.08 ? 18 : 8, rnd)).filter((s) => !buried(s, level0));
  const level2 = level1.flatMap((s) => (s[3] > 0.022 ? children(s, 9, rnd) : [])).filter((s) => !buried(s, level0));
  return { spheres: new Float32Array([...level0, ...level1, ...level2].flat()), shelfHeight, noiseOffset };
}

/** Horizontal extent of the cloud at height y: a wide mound that narrows into a tower. */
function profile(y) {
  return interpolate([[-0.45, 0.6], [-0.3, 0.77], [-0.15, 0.74], [0.05, 0.56], [0.25, 0.42], [0.5, 0.33], [0.66, 0.22], [0.75, 0.1]], y);
}

function children([x, y, z, r], count, rnd) {
  const result = [];
  while (result.length < count) {
    const dy = rnd() * 2 - 1;
    if (dy < -0.45) continue; // keep the underside comparatively flat
    const angle = rnd() * TAU;
    const ring = Math.sqrt(1 - dy * dy);
    const d = r * 0.88;
    result.push([x + Math.cos(angle) * ring * d, y + dy * d, z + Math.sin(angle) * ring * d, r * (0.28 + 0.24 * rnd())]);
  }
  return result;
}

function buried([x, y, z, r], spheres) {
  return spheres.some(([sx, sy, sz, sr]) => Math.hypot(x - sx, y - sy, z - sz) + r < sr * 0.98);
}

// ---------------------------------------------------------------- lightning

// time: seconds; side: angle from the camera's viewing direction (0 = facing us, + = screen right);
// bolt: whether a channel reaches the ground.
// At most 16 fit in the renderer. Add new ones at the end: the position in this list seeds the shape of a bolt.
const STRIKES = [
  { time: 0.62, side: 1.1, radius: 0.42, y: -0.08, power: 0.55 },
  { time: 2.08, side: -0.75, radius: 0.46, y: -0.2, power: 0.95, bolt: true },
  { time: 3.86, side: 0.9, radius: 0.45, y: 0.0, power: 0.45 },
  { time: 5.04, side: 0.62, radius: 0.47, y: -0.2, power: 1.15, bolt: true },
  { time: 6.98, side: -0.3, radius: 0.2, y: 0.34, power: 0.6 },
  { time: 8.04, side: 0.55, radius: 0.48, y: -0.2, power: 1.0, bolt: true },
  { time: 9.62, side: -1.0, radius: 0.45, y: -0.02, power: 0.65 },
  { time: 11.34, side: -0.7, radius: 0.5, y: -0.18, power: 1.15, bolt: true },
  { time: 12.62, side: 0.95, radius: 0.48, y: -0.1, power: 0.75 },
  { time: 13.28, side: -0.25, radius: 0.32, y: 0.0, power: 1.1 },
  { time: 15.14, side: 0.6, radius: 0.46, y: -0.18, power: 1.3, bolt: true },
  { time: 16.86, side: 0.8, radius: 0.48, y: -0.18, power: 1.0, bolt: true },
  { time: 18.36, side: -0.85, radius: 0.42, y: 0.05, power: 0.6 },
  { time: 6.04, side: -0.95, radius: 0.38, y: 0.12, power: 0.75 },
  { time: 19.46, side: 0.35, radius: 0.3, y: 0.2, power: 0.7 },
];

// Short loops: one strike to the ground and two flashes inside the cloud for about every five seconds.
function loopSchedule(loop) {
  const rounds = Math.max(1, Math.round(loop / 5));
  const length = loop / rounds;
  return Array.from({ length: rounds }, (_, i) => {
    const flip = i % 2 ? -1 : 1; // alternate sides
    return [
      { time: (i + 0.16) * length, side: 0.62 * flip, radius: 0.47, y: -0.2, power: 1.15, bolt: true },
      { time: (i + 0.5) * length, side: -0.8 * flip, radius: 0.4, y: 0.02, power: 0.7 },
      { time: (i + 0.74) * length, side: 0.3 * flip, radius: 0.3, y: 0.2, power: 0.6 },
    ];
  }).flat();
}

const CLOUD_BASE = -0.4;
const GROUND = -0.98;

// One entry per generation of channel: the return stroke, its branches, their twigs, and so on.
// Every generation is drawn equally thick; only the brightness drops.
const CHANNELS = [
  { gain: 1, detail: 7, forks: [7, 10], childLength: [0.13, 0.55] },
  { gain: 0.42, detail: 6, forks: [1, 4], childLength: [0.08, 0.26] },
  { gain: 0.17, detail: 5, forks: [0, 2], childLength: [0.05, 0.13] },
  { gain: 0.08, detail: 4, forks: [0, 0] },
];

const createStrikes = (schedule, azimuthAt) => schedule.map((spec, index) => {
  const rnd = random(100 + index * 17);
  const angle = azimuthAt(spec.time) + spec.side;
  const source = [Math.sin(angle) * spec.radius, spec.y, Math.cos(angle) * spec.radius];
  const pulses = [
    { at: 0, gain: 1 },
    { at: 0.11 + 0.07 * rnd(), gain: 0.45 + 0.25 * rnd() },
    { at: 0.3 + 0.1 * rnd(), gain: 0.65 + 0.3 * rnd() },
    { at: 0.5 + 0.12 * rnd(), gain: 0.25 + 0.2 * rnd() },
  ];
  const segments = spec.bolt ? boltSegments(source, rnd) : [];
  return { ...spec, source, pulses, segments, lights: strikeLights(source, segments, rnd) };
}).sort((a, b) => a.time - b.time);

/** Brightness of strike `s` at `time`: glow lights the cloud, bolt is the visible channel. */
function strikeState(s, time, duration) {
  const age = (((time - s.time) % duration) + duration) % duration;
  if (age > 2) return { glow: 0, bolt: 0, reach: 0 };
  let glow = 0;
  let bolt = 0;
  for (const { at, gain } of s.pulses) {
    const dt = age - at;
    if (dt < 0) continue;
    const attack = Math.min(1, 0.45 + dt / 0.03);
    glow += gain * attack * (0.8 * Math.exp(-dt / 0.07) + 0.2 * Math.exp(-dt / 0.24));
    bolt += gain * attack * Math.exp(-dt / 0.075);
  }
  return { glow: glow * s.power, bolt: bolt * s.power, reach: Math.min(1, 0.3 + age / 0.045) };
}

/** Point lights [x, y, z, weight] that illuminate cloud and rain; always four entries. */
function strikeLights(source, segments, rnd) {
  const [x, y, z] = source;
  const nearby = () => [x + 0.3 * (rnd() - 0.5), y + 0.3 * (rnd() - 0.3), z + 0.3 * (rnd() - 0.5), 0.35];
  if (!segments.length) return [[x, y, z, 1], nearby(), nearby(), nearby()];
  const onChannel = (height, weight) => {
    const main = segments.filter((s) => s.main);
    const best = main.reduce((a, b) => (Math.abs(b.a[1] - height) < Math.abs(a.a[1] - height) ? b : a));
    return [...best.a, weight];
  };
  return [[x, y, z, 1], nearby(), onChannel(-0.55, 0.3), onChannel(-0.8, 0.22)];
}

/** A branching discharge from inside the cloud to the ground. */
function boltSegments(source, rnd) {
  const between = (lo, hi) => lo + (hi - lo) * rnd();
  const segments = [];

  const addChannel = (from, to, generation, startReach) => {
    const { gain, detail, forks, childLength } = CHANNELS[generation];
    const main = generation === 0;
    const length = distance(from, to);
    const points = fractalPath(from, to, (main ? 0.19 : 0.2) * length, detail, rnd);
    const last = points.length - 1;
    const reachAt = (s) => Math.min(1, startReach + (s * length) / 0.85);
    for (let i = 0; i < last; i++) {
      const s = i / last;
      const fade = main ? Math.min(1, s * 5) : Math.pow(1 - s, 0.8);
      segments.push({ a: points[i], b: points[i + 1], gain: gain * fade, reach: reachAt(s), main });
    }

    const count = Math.round(between(...forks));
    for (let i = 0; i < count; i++) {
      // Stratified along the channel, so that branches do not all bunch up in one place.
      const s = (main ? 0.16 : 0.12) + (main ? 0.78 : 0.72) * ((i + rnd()) / count);
      const index = Math.floor(s * last);
      const origin = points[index];
      if (origin[1] > CLOUD_BASE + 0.12) continue;
      // Branches keep following the leader downwards, splayed out by 15 to 50 degrees.
      const ahead = points[Math.min(last, index + 6)];
      const behind = points[Math.max(0, index - 6)];
      const heading = normalize([0, 1, 2].map((k) => ahead[k] - behind[k] + (k === 1 ? -0.5 * distance(ahead, behind) : 0)));
      const direction = splay(heading, between(0.26, 0.87), rnd() * TAU);
      const size = childLength[0] + (childLength[1] - childLength[0]) * Math.pow(rnd(), 1.6) * (1 - 0.45 * s);
      const drop = Math.min(size, direction[1] < 0 ? (origin[1] - GROUND) / -direction[1] : size);
      addChannel(origin, origin.map((c, k) => c + direction[k] * drop), generation + 1, reachAt(s));
    }
  };

  const lean = () => between(-0.13, 0.13);
  addChannel(source, [source[0] * 0.95 + lean(), GROUND + 0.05 * rnd(), source[2] * 0.95 + lean()], 0, 0);
  return segments;
}

/** Tilt unit vector v by `tilt` radians, towards the direction given by `azimuth` around it. */
function splay(v, tilt, azimuth) {
  const side = normalize(cross(v, Math.abs(v[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const other = cross(v, side);
  const [c, s] = [Math.cos(tilt), Math.sin(tilt)];
  return v.map((_, k) => v[k] * c + (side[k] * Math.cos(azimuth) + other[k] * Math.sin(azimuth)) * s);
}

/** Midpoint displacement: a jagged path with 2^levels segments. */
function fractalPath(from, to, roughness, levels, rnd) {
  let points = [from, to];
  let amplitude = roughness;
  for (let level = 0; level < levels; level++) {
    const next = [points[0]];
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      next.push([0, 1, 2].map((k) => (a[k] + b[k]) / 2 + (rnd() - 0.5) * amplitude * (k === 1 ? 0.35 : 1)), b);
    }
    points = next;
    amplitude *= 0.56;
  }
  return points;
}

// ---------------------------------------------------------------- helpers

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(lo, hi, x) {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

function interpolate(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return points.at(-1)[1];
}

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v) {
  const length = Math.hypot(...v);
  return v.map((c) => c / length);
}
