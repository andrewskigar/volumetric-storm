// Offline output: every frame is rendered to completion, so playback speed never affects quality.
// Files are sent to the local server, which writes them into ./output.

import {
  BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality,
} from '/vendor/mediabunny.mjs';
import { layoutOf } from './layout.js';
import { DEFAULT_VIEW } from './storm.js';

export async function saveStill(renderer, canvas, { samples = 48, name, seed, ...view }) {
  await renderer.render(view, samples);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return upload(name ?? `storm-seed${seed}-${label(view)}.png`, blob);
}

export async function saveVideo(renderer, canvas, { fps = 60, samples = 6, megabits = 40, name, seed, loop, loopView = DEFAULT_VIEW, onProgress = () => {}, signal, ...view }) {
  const encoding = await pickEncoding(view.width, view.height, fps, megabits * 1e6);
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  let source = null;
  const frames = Math.round(renderer.duration * fps);
  for (let i = 0; i < frames; i++) {
    if (signal?.aborted) {
      await output.cancel();
      signal.throwIfAborted();
    }
    await renderer.render({ ...view, time: i / fps }, samples);
    if (!source) {
      source = new CanvasSource(canvas, encoding);
      output.addVideoTrack(source, { frameRate: fps });
      await output.start();
    }
    await source.add(i / fps, 1 / fps);
    onProgress((i + 1) / frames, i + 1, frames);
  }
  await output.finalize();
  const loopLabel = `-loop${loop}s${loopView === DEFAULT_VIEW ? '' : `-view${loopView}`}`;
  const blob = new Blob([output.target.buffer], { type: 'video/mp4' });
  return upload(name ?? `storm-seed${seed}${loop ? loopLabel : ''}-${view.height}p${fps}${variant(view)}.mp4`, blob);
}

/** H.264 plays everywhere, but its level must be raised by hand for large frames at high rates. */
async function pickEncoding(width, height, framerate, bitrate) {
  for (const codec of ['avc1.640033', 'avc1.640034', 'avc1.64003c']) { // High profile, levels 5.1, 5.2, 6.0
    const { supported } = await VideoEncoder.isConfigSupported({ codec, width, height, framerate, bitrate, latencyMode: 'quality' });
    if (supported) {
      return { codec: 'avc', fullCodecString: codec, quality: new Quality({ bitrate }), latencyMode: 'quality', keyFrameInterval: 1 };
    }
  }
  throw new Error(`This browser cannot encode H.264 at ${width}x${height}, ${framerate} fps. Use a recent Chrome or Edge.`);
}

/** The settings that are not at their usual value. cloudWidth, form and draft are only passed along for the name. */
function variant({ width, height, axes, zoom = 1, shift = 0, rain = 1, cloudWidth, form, draft }) {
  const percent = Math.round(shift * 100);
  return [
    zoom !== 1 && `-zoom${zoom}`,
    percent !== 0 && `-${percent > 0 ? 'up' : 'down'}${Math.abs(percent)}`,
    cloudWidth !== layoutOf([width, height]).cloudWidth && `-cloud${cloudWidth}`,
    form === 'anvil' && '-anvil',
    rain !== 1 && (rain ? `-rain${rain}` : '-dry'),
    axes && '-axes',
    draft && '-draft',
  ].filter(Boolean).join('');
}
const label = (view) => `${view.time.toFixed(3).padStart(6, '0')}s-${view.width}x${view.height}${variant(view)}`;

async function upload(name, blob) {
  const response = await fetch(`/output/${encodeURIComponent(name)}`, { method: 'PUT', body: blob });
  if (!response.ok) throw new Error(`Saving ${name} failed: ${await response.text()}`);
  return { name, bytes: blob.size, url: `/output/${encodeURIComponent(name)}` };
}
