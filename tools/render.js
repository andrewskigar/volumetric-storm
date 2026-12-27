// Command line export through the locally installed Chrome (headless, on the GPU). See the README for all flags.
//   npm run still  -- --time 15.2 [--layout vertical] [--draft]
//   npm run render -- [--loop 5] [--layout vertical] [--draft]

import path from 'node:path';
import { parseArgs } from 'node:util';
import puppeteer from 'puppeteer-core';
import { OUTPUT, startServer } from '../server.js';
import { LAYOUTS, SHIFT_RANGE, fitPixels, layoutOf, parseSize } from '../src/layout.js';
import { DEFAULT_SEED, FORMS } from '../src/cloud.js';
import { RAIN_RANGE } from '../src/rain.js';
import { DEFAULT_VIEW, LOOP_RANGE, WIDTH_RANGE } from '../src/storm.js';

const DRAFT_PIXELS = 960 * 540;

// "--shift -0.1" would otherwise be taken for a flag called -0.
const args = process.argv.slice(2).join('\n').replace(/^--shift\n(?=-[\d.])/m, '--shift=').split('\n');
const { positionals: [mode], values } = parseArgs({
  args,
  allowPositionals: true,
  options: {
    axes: { type: 'boolean', default: false },
    'cloud-width': { type: 'string' },
    draft: { type: 'boolean', default: false }, // small, quick and rough
    form: { type: 'string', default: FORMS[0] }, // heap or anvil
    fps: { type: 'string' },
    layout: { type: 'string' }, // horizontal or vertical: other defaults for size, zoom and cloud width
    loop: { type: 'string' }, // length of a short looping video in whole seconds
    megabits: { type: 'string', default: '40' },
    name: { type: 'string' },
    rain: { type: 'string', default: '1' }, // strength: 0 is dry, 2 a downpour
    samples: { type: 'string' },
    seed: { type: 'string', default: String(DEFAULT_SEED) }, // cloud shape: 0 to 999999
    shift: { type: 'string', default: '0' }, // moves the picture up by this fraction of its height
    size: { type: 'string' },
    time: { type: 'string' }, // several stills: --time 5.1,8.1
    zoom: { type: 'string' },
  },
});

function fail(message) {
  console.error(message);
  process.exit(1);
}
function numberIn([min, max], flag, text) {
  const value = Number(text);
  if (!text.trim() || !(value >= min && value <= max)) fail(`--${flag} takes a number from ${min} to ${max}.`);
  return value;
}

if (!['video', 'still'].includes(mode)) fail('Usage: node tools/render.js video|still [flags]. The README lists the flags.');
if (values.layout && !Object.hasOwn(LAYOUTS, values.layout)) fail('--layout is horizontal or vertical.');
if (!FORMS.includes(values.form)) fail(`--form is ${FORMS.join(' or ')}.`);
if (!/^\d{1,6}$/.test(values.seed)) fail('--seed takes a whole number from 0 to 999999.');
const askedSize = values.size && parseSize(values.size);
if (askedSize === null) fail('--size looks like 2560x1440.');
const layout = LAYOUTS[values.layout] ?? layoutOf(askedSize ?? LAYOUTS.horizontal.size);
const size = askedSize ?? layout.size;
const loop = mode === 'video' && values.loop !== undefined ? Number(values.loop) : null;
if (loop !== null && !(Number.isInteger(loop) && loop >= LOOP_RANGE[0] && loop <= LOOP_RANGE[1])) {
  fail(`--loop takes whole seconds from ${LOOP_RANGE[0]} to ${LOOP_RANGE[1]}. Leave it out for the full 20 second video.`);
}
const cloudWidth = values['cloud-width'] ? numberIn(WIDTH_RANGE, 'cloud-width', values['cloud-width']) : layout.cloudWidth;
const { draft } = values;
const [width, height] = draft ? fitPixels(size, DRAFT_PIXELS) : size;
const view = {
  width, height, draft, axes: values.axes, name: values.name,
  zoom: values.zoom ? numberIn([0.1, 10], 'zoom', values.zoom) : layout.zoom,
  shift: numberIn(SHIFT_RANGE, 'shift', values.shift),
  rain: numberIn(RAIN_RANGE, 'rain', values.rain),
  coarseness: draft ? 2 : 1,
};

const server = await startServer(0);
const browser = await puppeteer.launch({
  channel: 'chrome',
  headless: true,
  protocolTimeout: 0,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--force-high-performance-gpu'],
});
try {
  const started = Date.now();
  const page = await browser.newPage();
  page.on('pageerror', (error) => console.error(error));
  page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()); });
  let shown = -1;
  await page.exposeFunction('reportProgress', (fraction, text) => {
    const percent = Math.floor(fraction * 20) * 5;
    if (percent !== shown) console.log(`${text} ${percent}%`);
    shown = percent;
  });
  const query = new URLSearchParams({ headless: '', seed: values.seed, cloud: cloudWidth, form: values.form });
  if (draft) query.set('draft', '');
  if (loop) query.set('loop', loop);
  if (loop) query.set('view', Number(values.time ?? DEFAULT_VIEW));
  await page.goto(`${server.url}?${query}`);
  await page.waitForFunction(() => window.storm || window.stormError, { timeout: 60_000 });
  const failure = await page.evaluate(() => window.stormError);
  if (failure) throw new Error(failure);
  console.log('GPU:', await page.evaluate(() => window.storm.gpu));

  if (mode === 'still') {
    const samples = Number(values.samples ?? (draft ? 16 : 64));
    for (const time of (values.time ?? '15.2').split(',').map(Number)) {
      const saved = await page.evaluate((o) => window.storm.saveStill(o), { ...view, time, samples });
      console.log(path.join(OUTPUT, saved.name));
    }
  } else {
    const options = {
      ...view, megabits: Number(values.megabits), fps: Number(values.fps ?? (draft ? 30 : 60)), samples: Number(values.samples ?? (draft ? 2 : 6)),
    };
    const saved = await page.evaluate((o) => window.storm.saveVideo({
      ...o, onProgress: (fraction) => window.reportProgress(fraction, 'Rendering'),
    }), options);
    console.log(`${path.join(OUTPUT, saved.name)} (${(saved.bytes / 1e6).toFixed(0)} MB)`);
  }
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)} s`);
} finally {
  await browser.close();
  server.close();
}
