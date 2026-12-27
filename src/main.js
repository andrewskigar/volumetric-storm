import { saveStill, saveVideo } from './export.js';
import { SHIFT_RANGE, fitPixels, layoutOf, parseSize } from './layout.js';
import { QUALITY, createRenderer } from './renderer.js';
import { DEFAULT_SEED, FORMS } from './cloud.js';
import { RAIN_RANGE } from './rain.js';
import { DEFAULT_VIEW, LOOP_RANGE, WIDTH_RANGE, createScene } from './storm.js';

const FPS = 60;
const PREVIEW_PIXELS = 1920 * 1080; // composing happens at this size at most; only exports use the full one
const REFINED_SAMPLES = 48; // a paused frame keeps improving up to this many samples

const $ = (id) => document.getElementById(id);
const canvas = $('view');
const query = new URLSearchParams(location.search);
const headless = query.has('headless');

// Everything that decides what the picture looks like. It is kept in the address, so a reload or bookmark restores it.
const size = parseSize(query.get('size')) ?? [2560, 1440];
const layout = layoutOf(size);
const state = {
  seed: parseSeed(query.get('seed')) ?? DEFAULT_SEED,
  size,
  zoom: numberFrom('zoom', [0.1, 10]) ?? layout.zoom,
  shift: numberFrom('shift', SHIFT_RANGE) ?? 0,
  cloudWidth: numberFrom('cloud', WIDTH_RANGE) ?? layout.cloudWidth,
  form: FORMS.find((form) => form === query.get('form')) ?? FORMS[0],
  rain: numberFrom('rain', RAIN_RANGE) ?? 1,
  loop: parseLoop(query.get('loop')),
  loopView: numberFrom('view', [0, 20]) ?? DEFAULT_VIEW,
  axes: false,
};
const preview = { frame: state.loop ? 0 : Math.round(15.2 * FPS), playing: true, dirty: true, exporting: null };
let scene = null;

const frameCount = () => scene.duration * FPS;

try {
  await start();
} catch (error) {
  window.stormError = error.message;
  $('status').textContent = error.message;
  $('status').dataset.kind = 'error';
  console.error(error);
}

async function start() {
  const renderer = createRenderer(canvas);
  const exportQuality = query.has('draft') ? QUALITY.draft : QUALITY.export;
  await buildStorm(renderer, headless ? exportQuality : QUALITY.preview);

  if (headless) {
    const { seed, cloudWidth, form, loop, loopView } = state;
    window.storm = {
      gpu: gpuName(canvas),
      saveStill: (options) => saveStill(renderer, canvas, { seed, cloudWidth, form, ...options }),
      saveVideo: (options) => saveVideo(renderer, canvas, { seed, cloudWidth, form, loop, loopView, ...options }),
    };
    return;
  }
  $('status').textContent = '';
  $('controls').disabled = false;
  bindControls(renderer);
  runPreview(renderer);
}

/** Needed whenever the seed, cloud width, form or loop has changed. */
function buildStorm(renderer, quality) {
  scene = createScene({
    seed: state.seed, form: state.form, loop: state.loop, view: state.loopView, width: state.cloudWidth,
  });
  return renderer.bake(scene, {
    quality,
    onProgress: (fraction, label) => {
      $('status').textContent = `Building cloud ${state.seed}: ${label} ${Math.round(fraction * 100)}%`;
    },
  });
}

/** Exports use a finer cloud than the preview, which returns afterwards even if the export fails. */
async function withFineCloud(renderer, action) {
  try {
    await buildStorm(renderer, QUALITY.export);
    return await action();
  } finally {
    await buildStorm(renderer, QUALITY.preview);
  }
}

function parseSeed(text) {
  return /^\d{1,6}$/.test(text ?? '') ? Number(text) : null;
}

function parseLoop(text) {
  const seconds = Number(text);
  return Number.isInteger(seconds) && seconds >= LOOP_RANGE[0] && seconds <= LOOP_RANGE[1] ? seconds : undefined;
}

function numberFrom(name, [min, max]) {
  const value = Number(query.get(name) || NaN);
  return value >= min && value <= max ? value : null;
}

function rememberInAddress() {
  const usual = layoutOf(state.size);
  const values = {
    seed: state.seed !== DEFAULT_SEED && state.seed,
    size: state.size.join('x') !== '2560x1440' && state.size.join('x'),
    zoom: state.zoom !== usual.zoom && state.zoom,
    shift: state.shift !== 0 && state.shift,
    cloud: state.cloudWidth !== usual.cloudWidth && state.cloudWidth,
    form: state.form !== FORMS[0] && state.form,
    rain: state.rain !== 1 && String(state.rain),
    loop: state.loop ?? false,
    view: state.loop !== undefined && state.loopView !== DEFAULT_VIEW && state.loopView,
  };
  const next = new URLSearchParams(Object.entries(values).filter(([, value]) => value !== false));
  history.replaceState(null, '', next.size ? `?${next}` : location.pathname);
}

// ---------------------------------------------------------------- live preview

function runPreview(renderer) {
  let last = performance.now();
  let clock = preview.frame / FPS;
  let quality = 1; // share of the preview pixels; adapts while playing
  let slow = 0;

  const tick = async (now) => {
    const elapsed = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!preview.exporting) {
      if (preview.playing) {
        if (Math.floor(clock * FPS) % frameCount() !== preview.frame) clock = preview.frame / FPS; // moved from outside
        clock = (clock + elapsed) % scene.duration;
        preview.frame = Math.floor(clock * FPS) % frameCount();
        slow = slow * 0.95 + (elapsed > 0.024 ? 0.05 : 0);
        if (slow > 0.6 && quality > 0.3) { quality *= 0.7; slow = 0; }
        renderer.begin({ ...viewOptions(previewSize(quality)), coarseness: 2.5 });
        renderer.accumulate();
        renderer.present();
        preview.dirty = true;
        showFrame();
      } else {
        clock = preview.frame / FPS;
        if (preview.dirty) {
          preview.dirty = false;
          renderer.begin(viewOptions(previewSize(1)));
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

/** The shape of the export, no larger than it appears on this screen. */
function previewSize(quality) {
  const [width, height] = state.size;
  const onScreen = Math.min(innerWidth / width, innerHeight / height) * devicePixelRatio;
  return fitPixels(state.size, Math.min(PREVIEW_PIXELS, width * height * onScreen ** 2) * quality);
}

function viewOptions([width, height]) {
  const { seed, zoom, shift, axes, cloudWidth, form, rain } = state;
  return { time: preview.frame / FPS, width, height, seed, zoom, shift, axes, cloudWidth, form, rain };
}

function showFrame() {
  $('scrub').value = preview.frame;
  $('readout').value = `${(preview.frame / FPS).toFixed(2)} s`;
  if (document.activeElement !== $('frame')) $('frame').value = preview.frame;
}

// ---------------------------------------------------------------- controls

/** Bring all inputs in line with the state. */
function showState() {
  const { seed, zoom, shift, cloudWidth, form, rain, loop } = state;
  const lastFrame = frameCount() - 1;
  $('scrub').max = $('frame').max = lastFrame;
  $('marks').replaceChildren(...scene.strikes.map((s) => {
    const mark = document.createElement('option');
    mark.value = peakFrame(s);
    return mark;
  }));
  choose($('size'), state.size.join('x'), state.size.join(' × '));
  choose($('loop'), String(loop ?? ''), `${loop} s loop`);
  $('seed').value = seed;
  $('zoom').value = zoom;
  $('shift').value = shift;
  $('cloud').value = cloudWidth;
  $('form').value = form;
  $('rain').value = rain;
  $('axes').checked = state.axes;
  $('video').textContent = `Export ${scene.duration} s video`;
}

/** Select a value, adding it first if it came from the address and is not on the list. */
function choose(select, value, label) {
  if (![...select.options].some((option) => option.value === value)) select.add(new Option(label, value));
  select.value = value;
}

function peakFrame(strike) {
  return Math.round((strike.time + 0.05) * FPS) % frameCount();
}

function bindControls(renderer) {
  [$('shift').min, $('shift').max] = SHIFT_RANGE;
  [$('cloud').min, $('cloud').max] = WIDTH_RANGE;
  [$('rain').min, $('rain').max] = RAIN_RANGE;
  showState();

  const setPlaying = (playing) => {
    preview.playing = playing;
    $('play').textContent = playing ? 'Pause' : 'Play';
  };
  const seek = (frame) => {
    setPlaying(false);
    preview.frame = ((Math.round(frame) % frameCount()) + frameCount()) % frameCount();
    preview.dirty = true;
    showFrame();
  };
  const toNextStrike = () => {
    const peaks = scene.strikes.map(peakFrame).sort((a, b) => a - b);
    seek(peaks.find((f) => f > preview.frame) ?? peaks[0]);
  };
  // Runs something that needs the renderer to itself, with the preview paused.
  const run = async (action) => {
    const abort = new AbortController();
    preview.exporting = abort;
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
      preview.exporting = null;
      preview.dirty = true;
      document.body.classList.remove('exporting');
    }
  };
  const still = () => run(() => {
    setPlaying(false);
    return withFineCloud(renderer, () => {
      $('status').textContent = 'Rendering still…';
      return saveStill(renderer, canvas, viewOptions(state.size));
    });
  });
  const video = () => run((signal) => withFineCloud(renderer, () => saveVideo(renderer, canvas, {
    ...viewOptions(state.size), fps: FPS, loop: state.loop, loopView: state.loopView, signal,
    onProgress: (fraction, done, total) => { $('status').textContent = `Rendering video: frame ${done} of ${total}`; },
  })));

  /** Change part of the state. Only a different cloud or lightning schedule takes time to build. */
  const change = async (changes) => {
    if (preview.exporting) return;
    const rebuild = ['seed', 'cloudWidth', 'form', 'loop'].some((key) => key in changes && changes[key] !== state[key]);
    Object.assign(state, changes);
    rememberInAddress();
    if (rebuild) await run(() => buildStorm(renderer, QUALITY.preview));
    preview.frame %= frameCount();
    preview.dirty = true;
    showState();
    showFrame();
  };
  const changeSize = (next) => {
    const usual = layoutOf(next);
    change({ size: next, ...(usual === layoutOf(state.size) ? {} : { zoom: usual.zoom, cloudWidth: usual.cloudWidth, shift: 0 }) });
  };
  const changeLoop = async (loop) => {
    if (loop === state.loop) return;
    // A loop looks from the side that is on screen now; the full video resumes from there.
    const loopView = state.loop ? state.loopView : Number((preview.frame / FPS).toFixed(2));
    await change({ loop, loopView });
    seek(loop ? 0 : loopView * FPS);
    setPlaying(true);
  };

  $('play').onclick = () => setPlaying(!preview.playing);
  $('strike').onclick = toNextStrike;
  $('scrub').oninput = (e) => seek(e.target.valueAsNumber);
  $('frame').onchange = (e) => { if (Number.isFinite(e.target.valueAsNumber)) seek(e.target.valueAsNumber); };
  $('axes').onchange = (e) => change({ axes: e.target.checked });
  $('zoom').oninput = (e) => change({ zoom: e.target.valueAsNumber });
  $('shift').oninput = (e) => change({ shift: e.target.valueAsNumber });
  $('cloud').onchange = (e) => change({ cloudWidth: e.target.valueAsNumber });
  $('form').onchange = (e) => change({ form: e.target.value });
  $('rain').oninput = (e) => change({ rain: e.target.valueAsNumber });
  $('size').onchange = (e) => changeSize(parseSize(e.target.value));
  $('loop').onchange = (e) => changeLoop(parseLoop(e.target.value));
  $('seed').onchange = (e) => {
    const seed = parseSeed(e.target.value);
    if (seed === null) e.target.value = state.seed;
    else change({ seed });
  };
  $('random').onclick = () => change({ seed: Math.floor(Math.random() * 100000) });
  $('still').onclick = still;
  $('video').onclick = video;
  $('cancel').onclick = () => preview.exporting?.abort();
  addEventListener('resize', () => { preview.dirty = true; });

  addEventListener('keydown', (e) => {
    if (preview.exporting || e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input[type=number], select')) return;
    const actions = {
      ' ': () => setPlaying(!preview.playing),
      ArrowLeft: () => seek(preview.frame - (e.shiftKey ? 10 : 1)),
      ArrowRight: () => seek(preview.frame + (e.shiftKey ? 10 : 1)),
      n: toNextStrike,
      a: () => change({ axes: !state.axes }),
      s: still,
      r: () => $('random').click(),
      h: () => document.body.classList.toggle('bare'),
    };
    const action = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    const onSlider = e.target.matches('input[type=range]:not(#scrub)');
    if (!action || (e.key === ' ' && e.target.matches('button, input[type=checkbox]')) || (e.key.startsWith('Arrow') && onSlider)) return;
    e.preventDefault();
    action();
  });
}

function gpuName(target) {
  const gl = target.getContext('webgl2');
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
}
