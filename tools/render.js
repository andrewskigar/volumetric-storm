// Command line export through the locally installed Chrome (headless, on the GPU).
//   npm run render -- [--seed 8] [--axes] [--fps 60] [--samples 6] [--size 2560x1440] [--zoom 1]
//   npm run still  -- --time 15.2 [--seed 8] [--axes] [--samples 64] [--size 3840x2160] [--zoom 1]

import path from 'node:path';
import { parseArgs } from 'node:util';
import puppeteer from 'puppeteer-core';
import { OUTPUT, startServer } from '../server.js';

const { positionals: [mode], values } = parseArgs({
  allowPositionals: true,
  options: {
    axes: { type: 'boolean', default: false },
    fps: { type: 'string', default: '60' },
    megabits: { type: 'string', default: '40' },
    name: { type: 'string' },
    samples: { type: 'string' },
    seed: { type: 'string' }, // cloud shape: 0 to 999999
    size: { type: 'string', default: '2560x1440' },
    time: { type: 'string', default: '15.2' }, // several stills: --time 5.1,8.1
    zoom: { type: 'string', default: '1' },
  },
});
const [width, height] = values.size.split('x').map(Number);
if (!['video', 'still'].includes(mode) || !/^\d{1,6}$/.test(values.seed ?? '0') || !(width > 0 && height > 0)) {
  console.error('Usage: node tools/render.js video|still [--size 2560x1440] [--time 15.2] [--seed 8] [--axes] [--zoom 1] [--samples n] [--fps 60]');
  process.exit(1);
}
const view = { width, height, axes: values.axes, zoom: Number(values.zoom), name: values.name };

const server = await startServer(0);
const browser = await puppeteer.launch({
  channel: 'chrome',
  headless: true,
  protocolTimeout: 0,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--force-high-performance-gpu'],
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (error) => console.error(error));
  page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()); });
  let shown = -1;
  await page.exposeFunction('reportProgress', (fraction, text) => {
    const percent = Math.floor(fraction * 20) * 5;
    if (percent !== shown) console.log(`${text} ${percent}%`);
    shown = percent;
  });
  await page.goto(`${server.url}?headless${values.seed ? `&seed=${values.seed}` : ''}`);
  await page.waitForFunction(() => window.storm || window.stormError, { timeout: 60_000 });
  const failure = await page.evaluate(() => window.stormError);
  if (failure) throw new Error(failure);
  console.log('GPU:', await page.evaluate(() => window.storm.gpu));

  const started = Date.now();
  if (mode === 'still') {
    for (const time of values.time.split(',').map(Number)) {
      const saved = await page.evaluate((o) => window.storm.saveStill(o), { ...view, time, samples: Number(values.samples ?? 64) });
      console.log(path.join(OUTPUT, saved.name));
    }
  } else {
    const options = { ...view, fps: Number(values.fps), samples: Number(values.samples ?? 6), megabits: Number(values.megabits) };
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
