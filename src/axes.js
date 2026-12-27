// The optional measuring box: silhouette edges with ticks and labels, plus the far corner tripod.

const AXES = ['X', 'Y', 'Z'];

/** `breadth` is the width of the storm: the box is that much wider than it is high. */
export function drawAxes(canvas, width, height, view, breadth) {
  const sides = [-breadth, breadth];
  const corners = sides.flatMap((x) => [-1, 1].flatMap((y) => sides.map((z) => [x, y, z])));
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const unit = height / 1440;
  const scale = height / 2 / view.halfHeight;
  const project = (p) => [width / 2 + dot(p, view.right) * scale, height / 2 - (dot(p, view.up) + view.offset) * scale];

  // In an orthographic view the nearest and farthest corners fall inside the outline.
  const byDepth = corners.toSorted((a, b) => dot(a, view.toCamera) - dot(b, view.toCamera));
  const [far, near] = [byDepth[0], byDepth.at(-1)];
  const centre = project([0, 0, 0]);

  const line = (a, b, thickness, alpha) => {
    ctx.strokeStyle = `rgb(255 255 255 / ${alpha})`;
    ctx.lineWidth = thickness * unit;
    ctx.beginPath();
    ctx.moveTo(...a);
    ctx.lineTo(...b);
    ctx.stroke();
  };

  ctx.font = `${19 * unit}px "Courier New", monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const corner of corners) {
    AXES.forEach((name, axis) => {
      const other = corner.with(axis, -corner[axis]);
      const [a, b] = [project(corner), project(other)];
      if (corner === near || same(other, near)) return;
      if (corner === far) {
        line(a, mix(a, b, 0.07), 2, 0.5);
        return;
      }
      if (same(other, far)) return;
      line(a, mix(a, b, 0.07), 3, 0.95);
      if (corner[axis] > 0) return; // each edge once from here on

      line(a, b, 1.2, 0.38);
      const along = [b[0] - a[0], b[1] - a[1]];
      const length = Math.hypot(...along);
      if (length < 60 * unit) return;
      let outward = [-along[1] / length, along[0] / length];
      const middle = mix(a, b, 0.5);
      if ((middle[0] - centre[0]) * outward[0] + (middle[1] - centre[1]) * outward[1] < 0) outward = outward.map((c) => -c);
      const offset = (p, d) => [p[0] + outward[0] * d * unit, p[1] + outward[1] * d * unit];
      for (let i = 1; i < 8; i++) {
        const p = mix(a, b, i / 8);
        line(p, offset(p, i === 4 ? 15 : i % 2 ? 5 : 9), i === 4 ? 2 : 1.2, i === 4 ? 0.75 : 0.45);
      }
      ctx.fillStyle = 'rgb(255 255 255 / 0.62)';
      ctx.fillText(`${name} 1/2`, ...offset(middle, axis === 1 ? 54 : 34));
    });
  }
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const same = (a, b) => a.every((v, i) => v === b[i]);
