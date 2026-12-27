// Deterministic description of the storm: camera, motion and what happens when. The parts are in cloud.js, lightning.js
// and rain.js. Everything is a pure function of a seed and the time, so any frame can be reproduced exactly.
// World space is y up, from -1 (ground) to 1. A cloud of width 1 fits the box [-1,1] horizontally; wider clouds
// need a box that is larger by the same factor.

import { DEFAULT_SEED, cloudInterior, cloudShape } from './cloud.js';
import { STRIKES, createGlows, createStrikes, glowGains, loopSchedule, strikeState } from './lightning.js';
import { TAU, normalize } from './maths.js';
import { rainInterior, rainfall } from './rain.js';

const ORBIT = 20; // seconds for one turn around the cloud, which is also the length of the full video
export const SUN_DIR = normalize([-0.46, 0.86, -0.12]);

const CAMERA_ELEVATION = 0.342; // radians, ~19.6 degrees
const CAMERA_START_AZIMUTH = Math.PI / 4;
export const LOOP_RANGE = [3, 15]; // seconds
export const DEFAULT_VIEW = 5.1; // seconds into the full video; short loops look from there
const LOOP_SWAY = 0.16; // radians to either side
const HALF_VIEW_HEIGHT = 1.494; // world units from screen centre to top edge at zoom 1
export const WIDTH_RANGE = [1, 2]; // of the cloud
const LIGHTNING_MARGIN = 0.05; // kept free at every edge, as a share of the width of cloud and rain

const orbitAzimuth = (time) => CAMERA_START_AZIMUTH + (TAU * time) / ORBIT;

/**
 * The storm of the given cloud seed and form, and everything that changes over time. Each motion ends exactly where it began, so the video loops.
 * Without options the camera circles the storm once. With `loop` (whole seconds, see LOOP_RANGE) it sways
 * around the direction that the full video shows at `view` seconds, and a shorter lightning schedule is used.
 * `width` stretches the storm sideways (see WIDTH_RANGE).
 */
export function createScene({ seed = DEFAULT_SEED, form, loop, view = DEFAULT_VIEW, width = 1 } = {}) {
  const cloud = cloudShape(seed, width, form);
  const rain = rainfall(seed, width);
  const interiors = { width, cloud: cloudInterior(cloud.body, LIGHTNING_MARGIN), rain: rainInterior(rain.shafts, LIGHTNING_MARGIN) };
  const duration = loop ?? ORBIT;
  const azimuthAt = loop
    ? (time) => orbitAzimuth(view) + LOOP_SWAY * Math.sin((TAU * time) / loop)
    : orbitAzimuth;
  const strikes = createStrikes(loop ? loopSchedule(loop) : STRIKES, azimuthAt, interiors);
  const glows = createGlows(duration, azimuthAt, interiors);
  return {
    duration,
    width,
    form,
    cloud,
    rain,
    strikes,
    lamps: [...glows.lamps, ...strikes.map((s) => s.lamp)],
    camera: (time, framing) => camera(azimuthAt(time), framing),
    /** strikes: see strikeState. lamps: brightness of each. */
    lightning(time) {
      const states = strikes.map((s) => strikeState(s, time, duration));
      return { strikes: states, lamps: [...glowGains(glows, time, duration), ...states.map((s) => s.glow)] };
    },
    motion: loop ? (time) => loopMotion(time, loop) : orbitMotion,
  };
}

// Offsets into the tiling noise. The full video slides by whole periods of the noise...
function orbitMotion(time) {
  const phase = time / ORBIT;
  return { uSlowDrift: [0, -phase, 0], uQuickDrift: [phase, -2 * phase, 0], uRainFall: 9 * phase, uRainSurge: 2 * phase, uDropFall: phase, uWispDrift: phase };
}

// ...which would look rushed in a few seconds, so short loops drift in a circle at the same speed.
function loopMotion(time, loop) {
  const angle = (TAU * time) / loop;
  const radius = loop / ORBIT / TAU;
  const [x, y] = [radius * Math.cos(angle), radius * Math.sin(angle)];
  return {
    uSlowDrift: [x, y, 0], uQuickDrift: [2.2 * y, 2.2 * x, 0],
    uRainFall: (Math.max(1, Math.round((9 * loop) / ORBIT)) * time) / loop, uRainSurge: time / loop, uDropFall: time / loop, uWispDrift: y,
  };
}

/** `shift` moves the picture up by that fraction of the frame height; negative values move it down. */
function camera(azimuth, { zoom = 1, shift = 0 } = {}) {
  const [sa, ca] = [Math.sin(azimuth), Math.cos(azimuth)];
  const [se, ce] = [Math.sin(CAMERA_ELEVATION), Math.cos(CAMERA_ELEVATION)];
  return {
    azimuth,
    toCamera: [sa * ce, se, ca * ce],
    right: [ca, 0, -sa],
    up: [-sa * se, ce, -ca * se],
    halfHeight: HALF_VIEW_HEIGHT / zoom,
    offset: (2 * shift * HALF_VIEW_HEIGHT) / zoom, // world units that the centre of the storm sits above mid-screen
  };
}
