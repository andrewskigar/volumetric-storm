// The cloud's shape: a pure function of its seed.

import { TAU, interpolate, random, smoothstep } from './maths.js';

export const DEFAULT_SEED = 8;
export const FORMS = ['heap', 'anvil'];

/**
 * Everything about the cloud that depends on the seed and form:
 * spheres (Float32Array of x, y, z, radius), body (the big ones among them, as arrays), shelfHeight, and an offset into the detail noise.
 * A heap is a broad mound with a tower. An anvil is a fully grown thunderhead: a tall tower whose top has hit the
 * ceiling of the weather and spread out flat, with a small dome where the strongest updraft overshoots.
 */
export function cloudShape(seed = DEFAULT_SEED, breadth = 1, form = 'heap') {
  return form === 'anvil' ? anvilShape(seed, breadth) : heapShape(seed, breadth);
}

/**
 * A `breadth` above 1 spreads the base, adds side towers and lengthens the shelf; billows keep their size.
 */
function heapShape(seed, breadth) {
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
    const spread = breadth + (1 - breadth) * 0.55 * tower; // the main tower widens less than the base
    return profile(y > 0 ? y / towerHeight : y) * (width + (towerWidth - width) * tower) * spread;
  };
  const axis = (y) => lean.map((l) => l * Math.max(0, y + 0.1));

  // Solid core so that no holes open up in the middle.
  const parents = [[-0.2, 0.3], [0.0, 0.29], [0.2, 0.25], [0.4, 0.2], [0.54, 0.16]].map(([y, r]) => {
    const height = y > 0 ? y * towerHeight : y;
    const [cx, cz] = axis(height);
    return [cx, height, cz, Math.min(r, extent(height) * 0.8)];
  });
  for (let i = 0; i < Math.round(95 * breadth ** 2); i++) {
    const level = -0.34 + 0.98 * Math.pow(rnd(), 1.75);
    const y = level > 0 ? level * towerHeight : level;
    const limit = extent(y);
    const [cx, cz] = axis(y);
    const r = Math.min(limit * 0.6, 0.085 + 0.12 * rnd() * (y < 0.1 ? 1 : 0.75), y + 0.5);
    const angle = rnd() * TAU;
    const distance = (limit - r) * Math.pow(rnd(), 0.35) * (0.88 + 0.24 * rnd());
    parents.push([cx + Math.cos(angle) * distance, y, cz + Math.sin(angle) * distance, r]);
  }

  if (breadth > 1) parents.push(...sideTowers(breadth, towerHeight, random(Math.imul(seed, 6151) + 3)));

  // Anvil: a thin shelf blown towards +X near the top of the tower.
  const shelf = [];
  const [shelfX, shelfZ] = axis(shelfHeight);
  for (let i = 0; i < Math.round(110 * breadth); i++) {
    const along = Math.pow(rnd(), 0.8);
    const spread = shelfWidth * (1 - 0.7 * along);
    const r = (0.115 - 0.075 * along) * (0.7 + 0.6 * rnd());
    shelf.push([
      shelfX + 0.04 + (shelfLength * breadth - shelfX) * along,
      shelfHeight + 0.1 * along + 0.07 * (rnd() - 0.5),
      shelfZ + (rnd() * 2 - 1) * spread, r,
    ]);
  }

  // Loose puffs hovering next to the main body.
  const puffs = [];
  for (let i = 0; i < 6; i++) {
    const y = between(-0.3, 0.25);
    const angle = rnd() * TAU;
    const distance = Math.min(0.86 * breadth, extent(y) + between(0.03, 0.1));
    puffs.push([Math.cos(angle) * distance, y, Math.sin(angle) * distance, between(0.03, 0.06)]);
  }

  const body = [...parents, ...shelf];
  return { body, spheres: withBillows([...body, ...puffs], rnd), shelfHeight, noiseOffset };
}

function anvilShape(seed, breadth) {
  const rnd = random(Math.imul(seed, 7919) + 2);
  const between = (lo, hi) => lo + (hi - lo) * rnd();
  const shelfHeight = between(0.45, 0.53);
  const top = shelfHeight + 0.22; // of the anvil; only the dome rises above it
  const base = between(0.66, 0.76);
  const waist = between(0.27, 0.33);
  const reach = between(0.44, 0.52) * breadth; // of the anvil, upwind; the wind aloft drags it out towards +X
  const plume = between(0.28, 0.4) * breadth;
  const noiseOffset = [0, 1, 2].map(() => Math.floor(between(-40, 40)));

  const spread = (y) => breadth + (1 - breadth) * 0.3 * smoothstep(-0.05, 0.25, y); // the tower widens less than the base
  const extent = (y) => spread(y) * interpolate(
    [[-0.4, base * 0.9], [-0.25, base], [-0.08, base * 0.92], [0.12, waist * 1.35], [0.27, waist], [shelfHeight - 0.08, waist * 1.2], [shelfHeight + 0.08, waist * 1.65]], y,
  );
  const body = [];
  for (let y = -0.25; y < shelfHeight + 0.05; y += 0.1) body.push([0, y, 0, Math.min(0.32, extent(y) * 0.75, top - y)]);
  for (let i = 0; i < 7; i++) {
    const angle = (TAU * i) / 7;
    body.push([Math.cos(angle) * base * breadth * 0.55, -0.2, Math.sin(angle) * base * breadth * 0.55, 0.22]);
  }
  for (let i = 0; i < Math.round(150 * breadth ** 1.5); i++) {
    const y = -0.34 + (shelfHeight + 0.38) * Math.pow(rnd(), 1.5);
    const r = Math.min(between(0.08, 0.19), extent(y) * 0.5, top - y);
    const angle = rnd() * TAU;
    const distance = (extent(y) - r) * (0.72 + 0.36 * rnd());
    body.push([Math.cos(angle) * distance, y, Math.sin(angle) * distance, r]);
  }

  // Thick near the tower, thin towards the rim, and flat on top.
  const anvil = [];
  for (let i = 0; i < Math.round(170 * breadth ** 2); i++) {
    const angle = rnd() * TAU;
    const out = Math.sqrt(rnd());
    const downwind = Math.max(0, Math.cos(angle)) ** 2;
    const rim = (reach + plume * downwind) * (0.9 + 0.12 * Math.sin(3 * angle + seed));
    const r = (0.19 - 0.13 * out) * between(0.75, 1.15);
    anvil.push([Math.cos(angle) * out * rim, top - r - 0.04 * out, Math.sin(angle) * out * rim * 0.85, r]);
  }
  const dome = Array.from({ length: 22 }, () => {
    const angle = rnd() * TAU;
    const out = Math.sqrt(rnd());
    return [Math.cos(angle) * out * waist * 0.8, top + 0.05 * (1 - out * out) - 0.05, Math.sin(angle) * out * waist * 0.8, between(0.08, 0.13)];
  });
  const whole = [...body, ...anvil, ...dome];
  return { body: whole, spheres: withBillows(whole, rnd), shelfHeight: shelfHeight + 0.05, noiseOffset };
}

/**
 * Where lightning can sit inside the cloud. keep() moves a point towards the middle until it is, with a margin (a share
 * of the cloud's width) to the edges.
 */
export function cloudInterior(body, margin) {
  const contains = ([x, y, z]) => body.some(([sx, sy, sz, r]) => (x - sx) ** 2 + (y - sy) ** 2 + (z - sz) ** 2 < r * r);
  const wellInside = ([x, y, z]) => contains([x, y, z]) && contains([x / (1 - 2 * margin), y, z / (1 - 2 * margin)]);
  return {
    contains,
    keep([x, y, z]) {
      for (let share = 1; share > 0; share -= 0.05) {
        const p = [x * share, y, z * share];
        if (wellInside(p)) return p;
      }
      return [0, Math.min(y, 0.2), 0];
    },
  };
}

/** Cover spheres with two generations of smaller ones; everything as x, y, z, radius in one array. */
function withBillows(level0, rnd) {
  const level1 = level0.flatMap((s) => children(s, s[3] > 0.08 ? 18 : 8, rnd)).filter((s) => !buried(s, level0));
  const level2 = level1.flatMap((s) => (s[3] > 0.022 ? children(s, 9, rnd) : [])).filter((s) => !buried(s, level0));
  return new Float32Array([...level0, ...level1, ...level2].flat());
}

/** What fills the extra room of a wide cloud: a solid ring inside the base, with lower towers growing out of it. */
function sideTowers(breadth, towerHeight, rnd) {
  const spheres = [];
  const start = rnd() * TAU;
  for (let i = 0; i < 7; i++) {
    const angle = start + (TAU * i) / 7;
    spheres.push([Math.cos(angle) * 0.42 * breadth, -0.2, Math.sin(angle) * 0.42 * breadth, 0.24]);
  }
  const count = Math.max(2, Math.round((breadth - 1) * 10));
  for (let i = 0; i < count; i++) {
    const angle = start + (TAU * (i + 0.6 * (rnd() - 0.5))) / count;
    const distance = (0.42 + 0.16 * rnd()) * breadth;
    const top = (0.14 + 0.3 * rnd()) * towerHeight;
    const girth = 0.15 + 0.07 * rnd();
    for (let j = 0; j < 16; j++) {
      const level = j / 15;
      const y = -0.12 + (top + 0.12) * level;
      const wobble = girth * 0.7 * Math.sqrt(rnd());
      const around = rnd() * TAU;
      spheres.push([
        Math.cos(angle) * distance + Math.cos(around) * wobble, y,
        Math.sin(angle) * distance + Math.sin(around) * wobble,
        girth * (1 - 0.45 * level) * (0.6 + 0.3 * rnd()),
      ]);
    }
  }
  return spheres;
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
  return spheres.some(([sx, sy, sz, sr]) => {
    const room = sr * 0.98 - r;
    return room > 0 && (x - sx) ** 2 + (y - sy) ** 2 + (z - sz) ** 2 < room ** 2; // Math.hypot is many times slower
  });
}
