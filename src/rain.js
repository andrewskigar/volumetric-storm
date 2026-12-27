// Where it rains: a pure function of the seed. As under a real storm, most of the rain falls in one heavy shaft with
// a few lighter ones beside it, and the rest of the cloud base stays dry.

import { TAU, random } from './maths.js';

export const MAX_SHAFTS = 8;
export const RAIN_RANGE = [0, 2]; // strength; 1 is the usual rain, 0 none
export const RAIN_BASE = -0.36; // height at which rain leaves the cloud; the ground is at -1
export const WIND = [0.27, 0.09]; // how far it blows the rain in x and z; see windDrift
const DROPS = 11000; // for a cloud of width 1

/**
 * shafts: Float32Array of x, z, radius, strength (MAX_SHAFTS entries, unused ones are zero), at the height of the cloud base.
 * drops: Float32Array of x, z, phase, variation. Each keeps falling along its own line within a shaft.
 */
export function rainfall(seed, breadth = 1) {
  const rnd = random(Math.imul(seed, 4409) + 5);
  const between = (lo, hi) => lo + (hi - lo) * rnd();

  const start = rnd() * TAU;
  const count = Math.min(MAX_SHAFTS, Math.round(4 * breadth));
  const shafts = Array.from({ length: count }, (_, i) => {
    const heavy = i === 0;
    const angle = start + (TAU * (i + 0.5 * rnd())) / count;
    const radius = (heavy ? between(0.36, 0.43) : between(0.25, 0.33)) * Math.sqrt(breadth);
    const distance = (heavy ? between(0.06, 0.18) : between(0.3, 0.4)) * breadth;
    return [Math.cos(angle) * distance, Math.sin(angle) * distance, radius, heavy ? 1 : between(0.4, 0.8)];
  });

  const share = shafts.map(([, , radius, strength]) => radius ** 2 * strength);
  const total = share.reduce((sum, s) => sum + s, 0);
  const drops = shafts.flatMap(([x, z, radius], i) => Array.from({ length: Math.round((DROPS * breadth * share[i]) / total) }, () => {
    const angle = rnd() * TAU;
    const distance = radius * Math.pow(rnd(), 0.6); // denser in the middle
    return [x + Math.cos(angle) * distance, z + Math.sin(angle) * distance, rnd(), rnd()];
  })).sort((a, b) => a[3] - b[3]); // mixes the shafts, so that lighter rain can leave out the end of the list

  const packed = new Float32Array(MAX_SHAFTS * 4);
  packed.set(shafts.flat());
  return { shafts: packed, drops: new Float32Array(drops.flat()) };
}

/** Sideways offset of the rain at height y. The wind is stronger higher up. The shaders do the same. */
function windDrift(y) {
  const drop = Math.max(0, RAIN_BASE - y);
  return WIND.map((w) => w * drop * (1.35 - 0.8 * drop));
}

/**
 * Where lightning can run through the rain. Each shaft counts, less a margin (a share of
 * the width of all rain), so that lightning keeps off the edges from wherever you look.
 */
export function rainInterior(shafts, margin) {
  const discs = [];
  for (let i = 0; i < shafts.length && shafts[i + 3] > 0; i += 4) discs.push([shafts[i], shafts[i + 1], shafts[i + 2]]);
  // The widest the rain can look from any side.
  const width = Math.max(...discs.flatMap(([x, z, r]) => discs.map(([x2, z2, r2]) => Math.hypot(x - x2, z - z2) + r + r2)));
  const inner = discs.map(([x, z, radius]) => ({ x, z, radius: radius - margin * width })).filter(({ radius }) => radius > 0.03);
  const outside = ({ x, z, radius }, [px, py, pz]) => {
    const [dx, dz] = windDrift(py);
    return Math.hypot(px - dx - x, pz - dz - z) - radius;
  };
  return {
    contains: (p) => inner.some((disc) => outside(disc, p) <= 0),
    /** The shaft closest to a point. keep() moves points into it, with some room left for a jagged channel. */
    nearest(p) {
      const disc = inner.reduce((a, b) => (outside(b, p) < outside(a, p) ? b : a));
      return {
        keep([px, py, pz]) {
          const [dx, dz] = windDrift(py);
          const away = Math.hypot(px - disc.x, pz - disc.z);
          const scale = Math.min(1, (0.5 * disc.radius) / Math.max(away, 1e-6));
          return [disc.x + (px - disc.x) * scale + dx, py, disc.z + (pz - disc.z) * scale + dz];
        },
      };
    },
  };
}
