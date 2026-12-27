// Horizontal and vertical pictures: what each starts out with, and the smaller sizes used while composing.

export const LAYOUTS = {
  horizontal: { size: [2560, 1440], zoom: 1, cloudWidth: 1.6 },
  vertical: { size: [1080, 2340], zoom: 0.75, cloudWidth: 1 },
};
export const SHIFT_RANGE = [-0.4, 0.4]; // how far the picture can move up, as a fraction of its height

export const layoutOf = ([width, height]) => LAYOUTS[width >= height ? 'horizontal' : 'vertical'];

/** The same shape with at most this many pixels, in the even numbers that video needs. */
export function fitPixels([width, height], pixels) {
  const scale = Math.min(1, Math.sqrt(pixels / (width * height)));
  return scale === 1 ? [width, height] : [width, height].map((side) => Math.max(2, Math.round((side * scale) / 2) * 2));
}

/** "2560x1440" as [2560, 1440], or null. */
export function parseSize(text) {
  const match = /^(\d{1,5})x(\d{1,5})$/.exec(text ?? '');
  const size = match?.slice(1).map(Number);
  return size?.every((side) => side > 0) ? size : null;
}
