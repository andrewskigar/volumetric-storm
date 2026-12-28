// Lightning: when and where it strikes, how each flash flickers, and the shape of its channels.
// The flicker follows real flashes. A strike to the ground starts with a faint leader that forks its way down. The moment
// it touches, the return stroke lights channel and branches at once; two to four weaker strokes follow about 60 ms apart
// and use the main channel only, one of which may leave it glowing for a while. Between the strikes the cloud never rests:
// flashes that stay inside it, runs of mostly dim pulses, keep rolling through it.

import { TAU, cross, distance, normalize, random } from './maths.js';

export const MAX_LAMPS = 40; // sources of light that can flicker independently: one per strike, the rest for glows; a multiple of 4
const GLOW_LAMPS = 24;

// Strikes to the ground.
// time: seconds, when the channel reaches the ground.
// side, radius, y: where it starts, relative to the camera at that moment and for a cloud of width 1. side is the angle
//   from the viewing direction: 0 = facing us, positive = screen right, beyond 1.6 = on the far side.
// These are wishes: every strike is moved as far as needed to stay within cloud and rain (see createStrikes).
// At most MAX_LAMPS - GLOW_LAMPS. Add new ones at the end: the position in this list seeds the shape of a bolt.
export const STRIKES = [
  { time: 2.08, side: -0.75, radius: 0.46, y: -0.1, power: 0.95 },
  { time: 5.04, side: 0.62, radius: 0.47, y: -0.1, power: 1.15 },
  { time: 8.04, side: 0.55, radius: 0.48, y: -0.1, power: 1.0 },
  { time: 11.34, side: -0.7, radius: 0.5, y: -0.1, power: 1.15 },
  { time: 15.14, side: 0.6, radius: 0.46, y: -0.1, power: 1.3 },
  { time: 16.86, side: 0.8, radius: 0.48, y: -0.1, power: 1.0 },
  // Further out to the sides.
  { time: 1.34, side: 1.05, radius: 0.47, y: -0.1, power: 1.1 },
  { time: 9.02, side: -1.05, radius: 0.47, y: -0.08, power: 1.15 },
  // Through the far side of the rain, where the cloud hides the upper part.
  { time: 14.32, side: 1.75, radius: 0.44, y: -0.1, power: 1.1 },
  // Through the near side of it.
  { time: 3.1, side: 0.4, radius: 0.55, y: -0.05, power: 1.0 },
  { time: 10.5, side: -0.45, radius: 0.55, y: -0.05, power: 1.05 },
  { time: 17.7, side: -0.1, radius: 0.55, y: -0.05, power: 1.05 },
  // In the longer pauses between the others.
  { time: 6.63, side: -0.5, radius: 0.5, y: -0.08, power: 1.1 },
  { time: 12.96, side: 0.25, radius: 0.5, y: -0.08, power: 1.1 },
  { time: 19.13, side: -0.65, radius: 0.5, y: -0.08, power: 1.05 },
];

// Short loops, for about every five seconds: strikes through the middle, the far side and the near side of the rain.
export function loopSchedule(loop) {
  const rounds = Math.max(1, Math.round(loop / 5));
  const length = loop / rounds;
  return Array.from({ length: rounds }, (_, i) => {
    const flip = i % 2 ? -1 : 1; // alternate sides
    return [
      { time: (i + 0.16) * length, side: 0.62 * flip, radius: 0.47, y: -0.1, power: 1.15 },
      { time: (i + 0.5) * length, side: -1.8 * flip, radius: 0.42, y: -0.08, power: 1.15 },
      { time: (i + 0.78) * length, side: -0.45 * flip, radius: 0.55, y: -0.05, power: 1.05 },
    ];
  }).flat();
}

const CLOUD_BASE = -0.4;
const GROUND = -0.98;
const ATTEMPTS = 24; // at a branch that stays where it is allowed
const DESCENT = -0.42; // how much every branch must head downwards; sideways ones look wrong

// One entry per generation of channel: the return stroke, its branches, their twigs, and so on.
// Every generation is drawn equally thick; only the brightness drops.
const CHANNELS = [
  { gain: 1, detail: 7, forks: [10, 13], childLength: [0.55, 1.35] },
  { gain: 0.5, detail: 6, forks: [2, 4], childLength: [0.1, 0.32] },
  { gain: 0.22, detail: 5, forks: [0, 2], childLength: [0.05, 0.13] },
  { gain: 0.11, detail: 4, forks: [0, 0] },
];

/**
 * Strikes with everything that is needed to draw them. lamp is a group of four point lights that flicker together.
 * The camera circles the storm, so what looks right from one side can hang in clear air from another. Everything is
 * therefore kept within cloud and rain in all three dimensions, and away from their edges: `cloud` and `rain` come from
 * cloudInterior() and rainInterior().
 */
export const createStrikes = (schedule, azimuthAt, { width, cloud, rain }) => schedule.map((spec, index) => {
  const rnd = random(100 + index * 17);
  const azimuth = azimuthAt(spec.time);
  const wanted = place(azimuth + spec.side, spec.radius * width, spec.y);
  const shaft = rain.nearest(wanted);
  const lean = () => 0.3 * rnd() - 0.15;
  const under = shaft.keep([wanted[0], CLOUD_BASE, wanted[2]]);
  const ground = shaft.keep([under[0] + lean(), GROUND + 0.05 * rnd(), under[2] + lean()]);
  // The cloud base is ragged, so just above it either will do.
  const allowed = (p) => (p[1] < CLOUD_BASE + 0.07 && rain.contains(p)) || (p[1] > CLOUD_BASE && cloud.contains(p));
  // Start as high as wanted, or lower if a gap between two towers is in the way.
  const starts = [0, 0.25, 0.5, 0.75, 1].map((s) => cloud.keep([under[0], spec.y + (CLOUD_BASE + 0.1 - spec.y) * s, under[2]]));
  const source = starts.find((start) => isClear(start, under, allowed)) ?? starts.at(-1);
  const segments = boltSegments([source, under, ground], rnd, { allowed, azimuth });
  return { ...spec, strokes: groundStrokes(random(9000 + index * 23)), segments, lamp: strikeLights(source, segments, cloud, rnd) };
}).sort((a, b) => a.time - b.time);

/** The point at an angle around the storm. */
const place = (angle, radius, y) => [Math.sin(angle) * radius, y, Math.cos(angle) * radius];

// ---------------------------------------------------------------- glows

const GLOWS_PER_SECOND = 4.5; // new flashes inside the cloud; each lasts about half a second

/**
 * The flashes that stay inside the cloud. lamps sit in a ring at changing heights and depths, and a flash rolls from one
 * to the next. pulses: { at, lamp, gain }, at in seconds. Most start on the side that faces the camera.
 */
export function createGlows(duration, azimuthAt, { width, cloud }) {
  const rnd = random(4211);
  const lamps = Array.from({ length: GLOW_LAMPS }, (_, i) => {
    const angle = (TAU * (i + 0.5 * rnd())) / GLOW_LAMPS;
    const radius = [0.5, 0.34, 0.42][i % 3] * width;
    return glowLights(cloud.keep(place(angle, radius, [-0.14, 0.24, 0.05, 0.4][i % 4] + 0.08 * (rnd() - 0.5))), cloud, rnd);
  });
  const count = Math.round(duration * GLOWS_PER_SECOND);
  const closeness = Math.min(1, width / 1.6); // in a narrow cloud the lamps add up
  const pulses = Array.from({ length: count }, (_, i) => {
    let at = ((i + 0.8 * rnd()) / count) * duration;
    const angle = azimuthAt(at) + (rnd() + rnd() - 1) * 1.7;
    const first = Math.round((angle / TAU) * GLOW_LAMPS);
    const step = (rnd() < 0.5 ? -1 : 1) * (2 + 2 * rnd()); // lamps to cross
    const power = (0.35 + 0.75 * rnd() ** 2) * closeness;
    const length = 5 + Math.floor(rnd() * 5);
    const brightest = Math.floor(rnd() * length);
    return Array.from({ length }, (_, j) => {
      const lamp = (((first + Math.round((step * j) / (length - 1))) % GLOW_LAMPS) + GLOW_LAMPS) % GLOW_LAMPS;
      const pulse = { at: at % duration, lamp, gain: power * (j === brightest ? 1 : 0.3 + 0.35 * rnd()) };
      at += 0.03 + 0.08 * rnd();
      return pulse;
    });
  }).flat();
  return { lamps, pulses };
}

/** Brightness of every glow lamp at a time. */
export function glowGains({ lamps, pulses }, time, duration) {
  const gains = lamps.map(() => 0);
  for (const { at, lamp, gain } of pulses) {
    const age = (((time - at) % duration) + duration) % duration;
    if (age < 1.2) gains[lamp] = Math.max(gains[lamp], gain * fadingLight(age));
  }
  return gains;
}

// ---------------------------------------------------------------- flicker

const LEADER = 0.07; // seconds; about twice as slow as a real one, which would be over in two frames
const HOLD = 0.035; // seconds that a stroke stays at full brightness, about the exposure of one video frame

/** at: seconds after the first stroke, gain: brightness, glow: seconds that the channel keeps glowing afterwards. */
function groundStrokes(rnd) {
  const strokes = [{ at: 0, gain: 1, glow: 0 }];
  const count = 3 + Math.floor(rnd() * 3);
  const lingering = 1 + Math.floor(rnd() * (count - 1)); // never the first one
  while (strokes.length < count) {
    const last = strokes.at(-1);
    const pause = 0.06 * Math.exp(0.9 * (rnd() + rnd() - 1)); // seconds, from 0.024 to 0.15 but mostly close to 0.06
    strokes.push({
      at: last.at + Math.max(0.035, pause) + last.glow, gain: 0.45 + 0.35 * rnd(), glow: strokes.length === lingering ? 0.08 + 0.16 * rnd() : 0,
    });
  }
  return strokes;
}

/** Light on the cloud, some time after a stroke. It lasts longer than the stroke, which bounces around inside. */
function fadingLight(age) {
  const fading = Math.max(0, age - HOLD);
  return 0.8 * Math.exp(-fading / 0.06) + 0.2 * Math.exp(-fading / 0.24);
}

/**
 * Brightness of a strike at a time. glow: of its lamp. leader: how far down it is, 0 to 1, or 0 once it has landed.
 * channel and branches: brightness of the main channel and of everything that forks off it.
 * beads: 0 to 1, how far the fading channel has broken up into beads.
 */
export function strikeState(strike, time, duration) {
  const { strokes, power } = strike;
  const sinceLeader = (((time - strike.time + LEADER) % duration) + duration) % duration;
  const age = sinceLeader - LEADER;
  const state = { glow: 0, leader: 0, channel: 0, branches: 0, beads: 0 };
  if (age > 2) return state;
  if (age < 0) {
    state.leader = sinceLeader / LEADER;
    state.glow = 0.05 * power * state.leader;
    return state;
  }
  for (const { at, gain, glow } of strokes) {
    const dt = age - at;
    if (dt < 0) continue;
    const fading = Math.max(0, dt - HOLD);
    const flash = gain * Math.exp(-fading / 0.045);
    const lingering = glow ? 0.3 * gain * (1 + 0.35 * Math.sin(dt * 90) * Math.sin(dt * 37)) * Math.exp(-Math.max(0, dt - glow) / 0.05) : 0;
    const light = power * (gain * fadingLight(dt) + 0.8 * lingering);
    // Each stroke takes over from the one before instead of adding to it.
    state.glow = Math.max(state.glow, light);
    state.channel = Math.max(state.channel, power * (flash + lingering));
    if (at === 0) state.branches = power * gain * Math.exp(-fading / 0.06);
    state.beads = Math.min(1, Math.max(0, fading - glow) / 0.09);
  }
  return state;
}

// ---------------------------------------------------------------- lights

const nearby = ([x, y, z], cloud, rnd) => [...cloud.keep([x + 0.3 * (rnd() - 0.5), y + 0.3 * (rnd() - 0.3), z + 0.3 * (rnd() - 0.5)]), 0.35];

/** Point lights [x, y, z, weight] that illuminate cloud and rain; always four entries. */
function glowLights(source, cloud, rnd) {
  return [[...source, 1], nearby(source, cloud, rnd), nearby(source, cloud, rnd), nearby(source, cloud, rnd)];
}

/** The same for a strike out of the cloud: some of its light comes from the channel below,
 * but only a little: rain that is lit too brightly hides the channel. */
function strikeLights(source, segments, cloud, rnd) {
  const main = segments.filter((s) => s.main);
  const onChannel = (height, weight) => {
    const best = main.reduce((a, b) => (Math.abs(b.a[1] - height) < Math.abs(a.a[1] - height) ? b : a));
    return [...best.a, weight];
  };
  return [[...source, 1], nearby(source, cloud, rnd), onChannel(-0.55, 0.2), onChannel(-0.8, 0.15)];
}

// ---------------------------------------------------------------- channels

/**
 * A branching discharge along the given points, which only branches below the cloud and only where `allowed(point)`.
 * azimuth is the direction of the camera.
 * reach: how far down the leader must be to show a segment. bead: how long a segment keeps glowing, 0 to 1.
 */
function boltSegments(path, rnd, { allowed, azimuth }) {
  const between = (lo, hi) => lo + (hi - lo) * rnd();
  const segments = [];
  const toTheRight = ([x, , z]) => x * Math.cos(azimuth) - z * Math.sin(azimuth); // as seen by the camera
  const total = routeLength(path);

  /** A jagged path that is allowed all the way. It gets straighter until it fits, or null if it never does. */
  const findPath = (route, roughness, detail, attempts = 5) => {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const points = fractalPath(route, roughness * 0.9 ** attempt, detail, rnd);
      if (points.every(allowed)) return points;
    }
    return null;
  };
  /** The main channel must not fail. Its legs are fitted one by one, so that a tight spot only straightens one of them. */
  const findMainPath = (route, roughness, detail) => route.slice(1).flatMap((end, i) => {
    const leg = [route[i], end];
    const points = findPath(leg, roughness, detail, 12) ?? fractalPath(leg, 0, detail, rnd);
    return i ? points.slice(1) : points;
  });

  const addChannel = (route, generation, startReach) => {
    const { gain, detail, forks, childLength } = CHANNELS[generation];
    const main = generation === 0;
    const length = routeLength(route);
    const points = main ? findMainPath(route, 0.17 * length, detail - 1) : findPath(route, 0.2 * length, detail);
    if (!points) return false;
    const beads = Array.from({ length: 24 }, () => rnd());
    const last = points.length - 1;
    const reachAt = (s) => Math.min(1, startReach + (s * length) / total);
    for (let i = 0; i < last; i++) {
      const s = i / last;
      const fade = main ? Math.min(1, s * 5) : Math.pow(1 - s, 0.8);
      segments.push({ a: points[i], b: points[i + 1], gain: gain * fade, reach: reachAt(s), main, bead: beads[Math.floor(s * beads.length)] });
    }

    const count = Math.round(between(...forks));
    const firstSide = rnd() < 0.5 ? -1 : 1;
    for (let i = 0; i < count; i++) {
      // Stratified along the channel, so that branches do not all bunch up in one place.
      const s = (main ? 0.16 : 0.12) + (main ? 0.78 : 0.72) * ((i + rnd()) / count);
      const index = Math.floor(s * last);
      const origin = points[index];
      if (origin[1] > CLOUD_BASE - 0.03) continue; // it would come out of the cloud too far away to belong to the bolt
      // Branches keep following the leader downwards, splayed out by 30 to 70 degrees.
      const ahead = points[Math.min(last, index + 6)];
      const behind = points[Math.max(0, index - 6)];
      const heading = normalize([0, 1, 2].map((k) => ahead[k] - behind[k] + (k === 1 ? -0.5 * distance(ahead, behind) : 0)));
      const size = childLength[0] + (childLength[1] - childLength[0]) * rnd() * (1 - 0.45 * s);
      for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        // Branches take turns to the left and right, so that they spread out instead of bunching up. If there is no room
        // on one side, try the other.
        const side = firstSide * (i % 2 ? -1 : 1) * (attempt < ATTEMPTS / 2 ? 1 : -1);
        const [direction] = [0, 1, 2, 3].map(() => splay(heading, between(0.5, 1.25), rnd() * TAU)).sort((a, b) => side * (toTheRight(b) - toTheRight(a)));
        if (direction[1] > DESCENT) continue;
        const drop = Math.min(size * 0.95 ** (attempt % (ATTEMPTS / 2)), (origin[1] - GROUND) / -direction[1]);
        const end = origin.map((c, k) => c + direction[k] * drop);
        if (allowed(end) && addChannel([origin, end], generation + 1, reachAt(s))) break;
      }
    }
    return true;
  };

  addChannel(path, 0, 0);
  return segments;
}

/** Tilt unit vector v by `tilt` radians, towards the direction given by `azimuth` around it. */
function splay(v, tilt, azimuth) {
  const side = normalize(cross(v, Math.abs(v[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const other = cross(v, side);
  const [c, s] = [Math.cos(tilt), Math.sin(tilt)];
  return v.map((_, k) => v[k] * c + (side[k] * Math.cos(azimuth) + other[k] * Math.sin(azimuth)) * s);
}

/** Midpoint displacement: a jagged path with 2^levels segments between each pair of points. */
function fractalPath(route, roughness, levels, rnd) {
  let points = route;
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

function isClear(from, to, allowed) {
  return Array.from({ length: 21 }, (_, i) => from.map((c, k) => c + ((to[k] - c) * i) / 20)).every(allowed);
}

function routeLength(route) {
  return route.slice(1).reduce((sum, point, i) => sum + distance(route[i], point), 0);
}
