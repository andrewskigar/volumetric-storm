import { saveStill, saveVideo } from './export.js';
import { EXPORT_GRID, PREVIEW_GRID, createRenderer } from './renderer.js';
import { DEFAULT_SEED, LOOP_RANGE, createScene } from './storm.js';

const FPS = 60;
const REFINED_SAMPLES = 48; // a paused frame keeps improving up to this many samples

const $ = (id) => document.getElementById(id);
const canvas = $('view');
const query = new URLSearchParams(location.search);
const headless = query.has('headless');
const loop = parseLoop(query.get('loop'));
const scene = createScene({ loop, view: Number(query.get('view') ?? 5.1) });
const { duration, strikes } = scene;
const FRAMES = duration * FPS;

const state = { frame: loop ? 0 : Math.round(15.2 * FPS), playing: true, axes: false, zoom: 1, seed: parseSeed(query.get('seed')) ?? DEFAULT_SEED, dirty: true, exporting: null };

try {
  await start();
} catch (error) {
  window.stormError = error.message;
  $('status').textContent = error.message;
  $('status').dataset.kind = 'error';
  console.error(error);
}

async function start() {
  const renderer = createRenderer(canvas, scene);
  await bakeCloud(renderer, headless ? EXPORT_GRID : PREVIEW_GRID);

  if (headless) {
    window.storm = {
      gpu: gpuName(canvas),
      saveStill: (options) => saveStill(renderer, canvas, { seed: state.seed, ...options }),
      saveVideo: (options) => saveVideo(renderer, canvas, { seed: state.seed, loop, ...options }),
    };
    return;
  }
  $('status').textContent = '';
  $('controls').disabled = false;
  bindControls(renderer);
  runPreview(renderer);
}

function bakeCloud(renderer, grid) {
  $('seed').value = state.seed;
  return renderer.bake(state.seed, {
    grid,
    onProgress: (fraction, label) => {
      $('status').textContent = `Building cloud ${state.seed}: ${label} ${Math.round(fraction * 100)}%`;
    },
  });
}

/** Exports use a finer cloud than the preview, which returns afterwards even if the export fails. */
async function withFineCloud(renderer, action) {
  try {
    await bakeCloud(renderer, EXPORT_GRID);
    return await action();
  } finally {
    await bakeCloud(renderer, PREVIEW_GRID);
  }
}

function parseSeed(text) {
  return /^\d{1,6}$/.test(text ?? '') ? Number(text) : null;
}

function parseLoop(text) {
  const seconds = Number(text);
  return Number.isInteger(seconds) && seconds >= LOOP_RANGE[0] && seconds <= LOOP_RANGE[1] ? seconds : undefined;
}

// ---------------------------------------------------------------- live preview

function runPreview(renderer) {
  let last = performance.now();
  let clock = state.frame / FPS;
  let scale = 0.75; // of 1440p; adapts while playing
  let slow = 0;

  const tick = async (now) => {
    const elapsed = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!state.exporting) {
      if (state.playing) {
        clock = (clock + elapsed) % duration;
        state.frame = Math.floor(clock * FPS) % FRAMES;
        slow = slow * 0.95 + (elapsed > 0.024 ? 0.05 : 0);
        if (slow > 0.6 && scale > 0.4) { scale -= 0.125; slow = 0; }
        renderer.begin({ ...viewOptions(Math.round(2560 * scale / 2) * 2, Math.round(1440 * scale / 2) * 2), coarseness: 2.5 });
        renderer.accumulate();
        renderer.present();
        state.dirty = true;
        showFrame();
      } else {
        clock = state.frame / FPS;
        if (state.dirty) {
          state.dirty = false;
          renderer.begin(viewOptions(2560, 1440));
          showFrame();
        }
        if (renderer.samples < REFINED_SAMPLES) {
          renderer.accumulate();
          renderer.present();
        }
      }
      await renderer.gpuIdle();
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const viewOptions = (width, height) => ({ time: state.frame / FPS, width, height, axes: state.axes, zoom: state.zoom, seed: state.seed });

function showFrame() {
  $('scrub').value = state.frame;
  $('readout').value = `${(state.frame / FPS).toFixed(2)} s`;
  if (document.activeElement !== $('frame')) $('frame').value = state.frame;
}

// ---------------------------------------------------------------- controls

function bindControls(renderer) {
  $('scrub').max = FRAMES - 1;
  $('frame').max = FRAMES - 1;
  $('video').textContent = `Export ${duration} s video`;
  $('marks').append(...strikes.map((s) => {
    const mark = document.createElement('option');
    mark.value = Math.round((s.time + 0.05) * FPS);
    return mark;
  }));

  const setPlaying = (playing) => {
    state.playing = playing;
    $('play').textContent = playing ? 'Pause' : 'Play';
  };
  const seek = (frame) => {
    setPlaying(false);
    state.frame = ((Math.round(frame) % FRAMES) + FRAMES) % FRAMES;
    state.dirty = true;
    showFrame();
  };
  const toggleAxes = (on) => {
    state.axes = $('axes').checked = on;
    state.dirty = true;
  };
  const toNextStrike = () => {
    const peaks = strikes.map((s) => Math.round((s.time + 0.05) * FPS));
    seek(peaks.find((f) => f > state.frame) ?? peaks[0]);
  };
  // Runs something that needs the renderer to itself, with the preview paused.
  const run = async (action) => {
    const abort = new AbortController();
    state.exporting = abort;
    document.body.classList.add('exporting');
    try {
      const saved = await action(abort.signal);
      if (!saved) {
        $('status').textContent = '';
        return;
      }
      const link = Object.assign(document.createElement('a'), { href: saved.url, target: '_blank', textContent: `output/${saved.name}` });
      $('status').replaceChildren('Saved ', link);
    } catch (error) {
      $('status').textContent = error.name === 'AbortError' ? 'Export cancelled.' : error.message;
    } finally {
      state.exporting = null;
      state.dirty = true;
      document.body.classList.remove('exporting');
    }
  };
  const still = () => run(() => {
    setPlaying(false);
    const [width, height] = $('size').value.split('x').map(Number);
    return withFineCloud(renderer, () => {
      $('status').textContent = 'Rendering still…';
      return saveStill(renderer, canvas, viewOptions(width, height));
    });
  });
  const video = () => run((signal) => withFineCloud(renderer, () => saveVideo(renderer, canvas, {
    ...viewOptions(2560, 1440), fps: FPS, loop, signal,
    onProgress: (fraction, done, total) => { $('status').textContent = `Rendering video: frame ${done} of ${total}`; },
  })));

  const changeSeed = (seed) => {
    if (state.exporting) return;
    state.seed = seed;
    query.set('seed', seed);
    history.replaceState(null, '', `?${query}`);
    run(() => bakeCloud(renderer, PREVIEW_GRID));
  };

  $('play').onclick = () => setPlaying(!state.playing);
  $('strike').onclick = toNextStrike;
  $('scrub').oninput = (e) => seek(e.target.valueAsNumber);
  $('frame').onchange = (e) => { if (Number.isFinite(e.target.valueAsNumber)) seek(e.target.valueAsNumber); };
  $('axes').onchange = (e) => toggleAxes(e.target.checked);
  $('zoom').oninput = (e) => { state.zoom = e.target.valueAsNumber; state.dirty = true; };
  $('seed').onchange = (e) => {
    const seed = parseSeed(e.target.value);
    if (seed === null) e.target.value = state.seed;
    else changeSeed(seed);
  };
  $('random').onclick = () => changeSeed(Math.floor(Math.random() * 100000));
  $('still').onclick = still;
  $('video').onclick = video;
  $('cancel').onclick = () => state.exporting?.abort();

  addEventListener('keydown', (e) => {
    if (state.exporting || e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input[type=number], select')) return;
    const actions = {
      ' ': () => setPlaying(!state.playing),
      ArrowLeft: () => seek(state.frame - (e.shiftKey ? 10 : 1)),
      ArrowRight: () => seek(state.frame + (e.shiftKey ? 10 : 1)),
      n: toNextStrike,
      a: () => toggleAxes(!state.axes),
      s: still,
      r: () => $('random').click(),
      h: () => document.body.classList.toggle('bare'),
    };
    const action = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!action || (e.key === ' ' && e.target.matches('button, input[type=checkbox]')) || (e.key.startsWith('Arrow') && e.target.id === 'zoom')) return;
    e.preventDefault();
    action();
  });
}

function gpuName(target) {
  const gl = target.getContext('webgl2');
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
}
