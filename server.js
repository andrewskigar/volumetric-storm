// Tiny static server, reachable from this computer only. PUT /output/<name> saves an export.

import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const OUTPUT = path.join(ROOT, 'output');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.png': 'image/png', '.mp4': 'video/mp4',
};
const ROUTES = new Map([
  ['/', 'index.html'],
  ['/vendor/mediabunny.mjs', 'node_modules/mediabunny/dist/bundles/mediabunny.min.mjs'],
]);

function resolveFile(pathname) {
  if (ROUTES.has(pathname)) return path.join(ROOT, ROUTES.get(pathname));
  const match = /^\/(src|output)\/([\w.-]+)$/.exec(pathname);
  return match && TYPES[path.extname(match[2])] ? path.join(ROOT, match[1], match[2]) : null;
}

async function handle(request, response) {
  // Refuse other websites: only pages served from here may read or write.
  const host = request.headers.host ?? '';
  const origin = request.headers.origin;
  if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host) || (origin && origin !== `http://${host}`)) {
    return response.writeHead(403).end('Forbidden');
  }
  const pathname = decodeURIComponent(new URL(request.url, `http://${host}`).pathname);
  const file = resolveFile(pathname);
  if (!file) return response.writeHead(404).end('Not found');

  if (request.method === 'PUT') {
    if (!pathname.startsWith('/output/')) return response.writeHead(405).end('Read only');
    await mkdir(OUTPUT, { recursive: true });
    const partial = `${file}.part`;
    try {
      await pipeline(request, createWriteStream(partial));
      await rename(partial, file);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    return response.writeHead(201).end();
  }

  const { size } = await stat(file);
  const headers = { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-store', 'accept-ranges': 'bytes' };
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
  if (range && Number(range[1]) < size) {
    const start = Number(range[1]);
    const end = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
    response.writeHead(206, { ...headers, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}` });
    return pipeline(createReadStream(file, { start, end }), response);
  }
  response.writeHead(200, { ...headers, 'content-length': size });
  return pipeline(createReadStream(file), response);
}

export function startServer(port) {
  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (error.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
      if (response.headersSent) return response.destroy();
      response.writeHead(error.code === 'ENOENT' ? 404 : 500).end(error.message);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() }));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { url } = await startServer(Number(process.env.PORT ?? 5173));
  console.log(`Storm is running at ${url}`);
}
