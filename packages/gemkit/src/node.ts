import { createReadStream, type Stats } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Duplex, Readable } from 'node:stream';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

import { serve as serveNode } from '@hono/node-server';
import { getMimeType } from 'hono/utils/mime';

import { trimTrailingSlash } from './constants';
import {
  createFetchHandler,
  createNodePlatform,
  type Handler,
  type HandlerOptions,
  type IsrStore,
  isQueryRequest,
} from './handler';
import type { Renderer } from './server';
import type { Platform } from './types';

export type { IsrStore };

// Background tasks not yet completed in `waitUntil` are awaited to finish when the server is shut down.
const tasks = new Set<Promise<unknown>>();

/** Platform context for development and Node.js servers. Processes do not exit after response, and background tasks only log errors. */
export const nodePlatform: Platform = createNodePlatform({
  waitUntil: (promise) => {
    const task = promise.catch((err) => console.error(err)).finally(() => tasks.delete(task));
    tasks.add(task);
  },
});

/** Wait for background task completion, where new tasks may be added during execution. */
async function drain() {
  while (tasks.size) await Promise.all(tasks);
}

export const getDistPaths = (distDir: string) => ({
  webDir: path.join(distDir, 'web'),
  serverDir: path.join(distDir, 'server'),
  serverEntry: path.join(distDir, 'server', 'index.js'),
  template: path.join(distDir, 'server', 'template.html'),
  /** The ISR page, prerendering results during build are also located here. */
  cacheDir: path.join(distDir, 'cache'),
});

export async function loadRenderer(distDir: string) {
  const { serverEntry, template } = getDistPaths(distDir);
  const { default: renderer }: { default: Renderer } = createRequire(serverEntry)(serverEntry);
  return { renderer, template: await readFile(template, 'utf8') };
}

/** Write files in parallel without blocking other page renderings. Write to a temporary file first, then rename it. During ISR re-rendering, the system will read the finalized file, avoiding partial writes. */
export function writeFiles(dir: string, files: Map<string, string>) {
  return Promise.all(
    [...files].map(async ([pathname, content]) => {
      const file = path.join(dir, decodeURIComponent(pathname));
      const tmp = `${file}.${crypto.randomUUID()}.tmp`;
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(tmp, content);
      await rename(tmp, file);
    }),
  );
}

/** File path within `dir`, or `undefined` for invalid paths or paths outside `dir`. */
function resolveFile(dir: string, pathname: string) {
  let file: string;
  try {
    file = path.join(dir, decodeURIComponent(pathname));
  } catch {
    // Invalid URL encoding, SSR renders 404 page
    return;
  }
  if (file.startsWith(dir + path.sep)) return file;
}

/** `undefined` when no file exists, `ENOTDIR` when a file exists in the path (e.g., `/a.png/__data.json`). */
async function readOptional<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
  }
}

const readDirFile = (dir: string) => async (pathname: string) => {
  const file = resolveFile(dir, pathname);
  return file && readOptional(() => readFile(file, 'utf8'));
};

/** The ISR file storage sets the write time to the file's modification time. */
export function createFsStore(dir: string): IsrStore {
  return {
    async get(pathname) {
      const file = resolveFile(dir, pathname);
      if (!file) return;
      const stats = await readOptional(() => stat(file));
      if (!stats) return;
      const content = await readOptional(() => readFile(file, 'utf8'));
      return content === undefined ? undefined : { content, time: stats.mtimeMs };
    },
    set: (files) => writeFiles(dir, files),
    delete: (files) =>
      Promise.all(
        files.map((pathname) => {
          const file = resolveFile(dir, pathname);
          return file && rm(file, { force: true });
        }),
      ),
  };
}

export interface NodeHandlerOptions extends Pick<HandlerOptions, 'origin' | 'isrStore'> {
  /** Prerendered file directory. Prefer files from this directory. */
  webDir?: string;
}

/** Request handler in Node.js, used by development server and `rsbuild preview`. Static files are served by Rsbuild */
export function createRequestHandler(
  renderer: Renderer,
  template: string,
  { webDir, ...options }: NodeHandlerOptions = {},
): Handler {
  return createFetchHandler(renderer, template, { ...options, readStatic: webDir ? readDirFile(webDir) : undefined });
}

/** Load server-side build and HTML template from `dist`, create a request handler in Node.js */
export async function loadHandler(distDir: string) {
  const { renderer, template } = await loadRenderer(distDir);
  const { webDir, cacheDir } = getDistPaths(distDir);
  return createRequestHandler(renderer, template, { webDir, isrStore: createFsStore(cacheDir) });
}

// Text content compression performs well. Images, fonts, and similar assets are already compressed.
const COMPRESSIBLE_TYPE = /^(?:text\/|application\/(?:[\w.-]+\+)?(?:json|javascript|xml)|image\/svg\+xml)/i;

// Compressing very small content results in minimal size reduction.
const MIN_COMPRESS_SIZE = 1024;

/** Compressed formats supported by browsers, with `br` preferred. */
function getEncodings(request: Request) {
  const accepted = (request.headers.get('accept-encoding') || '').split(',').flatMap((item) => {
    const [name, ...params] = item.split(';').map((part) => part.trim());
    return params.some((param) => /^q=0(?:\.0*)?$/.test(param)) ? [] : [name];
  });
  return (['br', 'gzip'] as const).filter((encoding) => accepted.includes(encoding));
}

const PRECOMPRESSED = { br: '.br', gzip: '.gz' };

/** The files in `/static/` are hashed output files from Rsbuild, with content that remains unchanged. */
const IMMUTABLE = 'public, max-age=31536000, immutable';

type Encoding = keyof typeof PRECOMPRESSED;

/** File path and cache validation requirements */
interface StaticFile {
  file: string;
  size: number;
  etag: string;
  lastModified: string;
}

interface StaticEntry extends StaticFile {
  type: string;
  cacheControl: string;
  compressible: boolean;
  /** Files compressed during build */
  encoded: Partial<Record<Encoding, StaticFile>>;
}

// Read small files in one go. Faster than streaming.
const STREAM_SIZE = 1024 * 1024;

const toStaticFile = (file: string, stats: Stats): StaticFile => ({
  file,
  size: stats.size,
  etag: `W/"${stats.size.toString(36)}-${Math.trunc(stats.mtimeMs).toString(36)}"`,
  lastModified: stats.mtime.toUTCString(),
});

/**
 * Files in `dir` do not change after build. Read once at startup, no filesystem access required during requests.
 * `key` is the request path. For directories (prerendered pages), `index.html` is used. Build-compressed files belong to the original files.
 */
async function indexFiles(dir: string) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = await Promise.all(
    entries.flatMap((entry) => {
      if (!entry.isFile()) return [];
      const file = path.join(entry.parentPath, entry.name);
      return [stat(file).then((stats) => toStaticFile(file, stats))];
    }),
  );
  const index = new Map<string, StaticEntry>();
  const encoded: [Encoding, StaticFile][] = [];
  for (const item of files) {
    const encoding = (Object.keys(PRECOMPRESSED) as Encoding[]).find((e) => item.file.endsWith(PRECOMPRESSED[e]));
    if (encoding) {
      encoded.push([encoding, item]);
      continue;
    }
    const pathname = `/${path.relative(dir, item.file).split(path.sep).join('/')}`;
    const type = getMimeType(item.file) || 'application/octet-stream';
    const entry: StaticEntry = {
      ...item,
      type,
      cacheControl: pathname.startsWith('/static/') ? IMMUTABLE : 'no-cache',
      compressible: COMPRESSIBLE_TYPE.test(type),
      encoded: {},
    };
    index.set(pathname, entry);
    if (pathname.endsWith('/index.html')) index.set(pathname.slice(0, -'/index.html'.length) || '/', entry);
  }
  const byFile = new Map([...index.values()].map((entry) => [entry.file, entry]));
  for (const [encoding, item] of encoded) {
    const entry = byFile.get(item.file.slice(0, -PRECOMPRESSED[encoding].length));
    if (entry?.compressible) entry.encoded[encoding] = item;
  }
  return index;
}

/**
 * Serve files from `dir` (returns `undefined` if missing), preferring precompressed files from build time.
 * Files with hash are cached long-term. Other files use ETag validation on each request.
 */
async function createStaticHandler(dir: string) {
  const index = await indexFiles(dir);
  return async (request: Request, { pathname }: URL): Promise<Response | undefined> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return;
    let key: string;
    try {
      key = trimTrailingSlash(decodeURIComponent(pathname));
    } catch {
      // Invalid URL encoding, SSR renders 404 page
      return;
    }
    const entry = index.get(key);
    if (!entry) return;
    const headers = new Headers({ 'content-type': entry.type, 'cache-control': entry.cacheControl });
    let target: StaticFile = entry;
    if (entry.compressible) {
      headers.set('vary', 'Accept-Encoding');
      const encoding = getEncodings(request).find((e) => entry.encoded[e]);
      if (encoding) {
        target = entry.encoded[encoding]!;
        headers.set('content-encoding', encoding);
      }
    }
    headers.set('etag', target.etag);
    headers.set('last-modified', target.lastModified);
    const match = request.headers.get('if-none-match');
    if (match?.split(',').some((value) => value.trim() === target.etag)) {
      return new Response(null, { status: 304, headers });
    }
    const { file, size } = target;
    const stream = (start?: number, end?: number) =>
      Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
    const head = request.method === 'HEAD';
    // Video needs segmented requests, e.g. Safari
    const range = target === entry && /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
    if (target === entry) headers.set('accept-ranges', 'bytes');
    if (range) {
      const start = range[1] ? Number(range[1]) : Math.max(size - Number(range[2]), 0);
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
      headers.set('content-range', `bytes ${start}-${end}/${size}`);
      headers.set('content-length', String(end - start + 1));
      return new Response(head ? null : stream(start, end), { status: 206, headers });
    }
    if (head || size > STREAM_SIZE) {
      headers.set('content-length', String(size));
      return new Response(head ? null : stream(), { headers });
    }
    // The `Content-Length` is set at runtime. Some clients may reject the response if it is set multiple times.
    return new Response(new Uint8Array(await readFile(file)), { headers });
  };
}

/**
 * Compress dynamic responses (pages, data, API routes). Output immediately after each write. Streamed page outputs are not buffered for compression.
 * Real-time compression reduces CPU rendering load using fast compression levels: Brotli 2 is twice as fast as gzip 6 and produces files that are approximately 20% smaller.
 * The output sizes of gzip 1 and gzip 6 are almost identical.
 */
function compressResponse(request: Request, response: Response) {
  const { headers, body, status } = response;
  if (!body || status !== 200 || headers.has('content-encoding') || request.method === 'HEAD') return response;
  if (!COMPRESSIBLE_TYPE.test(headers.get('content-type') || '')) return response;
  if (/\bno-transform\b/.test(headers.get('cache-control') || '')) return response;
  const length = headers.get('content-length');
  if (length && Number(length) < MIN_COMPRESS_SIZE) return response;
  const [encoding] = getEncodings(request);
  if (!encoding) return response;
  const { constants } = zlib;
  const stream =
    encoding === 'br'
      ? zlib.createBrotliCompress({
          flush: constants.BROTLI_OPERATION_FLUSH,
          params: { [constants.BROTLI_PARAM_QUALITY]: 2, [constants.BROTLI_PARAM_LGWIN]: 18 },
        })
      : zlib.createGzip({ flush: constants.Z_SYNC_FLUSH, level: 1 });
  const transform = Duplex.toWeb(stream) as unknown as ReadableWritablePair<Uint8Array, Uint8Array>;
  const result = new Response(body.pipeThrough(transform), response);
  result.headers.set('content-encoding', encoding);
  result.headers.append('vary', 'Accept-Encoding');
  result.headers.delete('content-length');
  return result;
}

const PRECOMPRESS_CONCURRENCY = 8;

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/**
 * Brotli's highest level is about 200x slower, yet the compression size is only 10% smaller.
 * Few files with hash in `/static/`—enable long-term caching with highest priority. Prerendered pages may be numerous—use level 5.
 */
const PAGE_BROTLI_QUALITY = 5;

/**
 * Compress text files in `dir` during build (client resources and prerendered pages)
 * Write `.br` and `.gz` files; Node.js server serves them directly without real-time compression.
 */
export async function precompress(dir: string) {
  const staticDir = path.join(dir, 'static') + path.sep;
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).flatMap((entry) => {
    const file = path.join(entry.parentPath, entry.name);
    return entry.isFile() && COMPRESSIBLE_TYPE.test(getMimeType(file) || '') ? [file] : [];
  });
  await Promise.all(
    Array.from({ length: PRECOMPRESS_CONCURRENCY }, async () => {
      for (let file = files.shift(); file !== undefined; file = files.shift()) {
        const content = await readFile(file);
        if (content.length < MIN_COMPRESS_SIZE) continue;
        const { constants } = zlib;
        await Promise.all([
          brotli(content, {
            params: {
              [constants.BROTLI_PARAM_QUALITY]: file.startsWith(staticDir)
                ? constants.BROTLI_MAX_QUALITY
                : PAGE_BROTLI_QUALITY,
              [constants.BROTLI_PARAM_SIZE_HINT]: content.length,
            },
          }).then((data) => writeFile(file + PRECOMPRESSED.br, data)),
          gzip(content, { level: constants.Z_BEST_COMPRESSION }).then((data) =>
            writeFile(file + PRECOMPRESSED.gzip, data),
          ),
        ]);
      }
    }),
  );
}

export interface AppOptions extends Pick<HandlerOptions, 'origin'> {
  /**
   * Project root directory containing `dist`
   * @default process.cwd()
   */
  root?: string;
  /** Pages with `revalidate` set use cached files by default in `dist/cache`, with shared storage (e.g., Redis) for multiple instances. */
  isrStore?: IsrStore;
  /**
   * Real-time compression of dynamic responses (pages, data, API routes) consumes CPU during rendering.
   * Can be disabled when deployed behind a CDN or reverse proxy that performs compression. Statically built files always use compression.
   * @default true
   */
  compress?: boolean;
}

export interface App {
  /** Handle requests for files in `dist/web` (including prerendered pages); all other requests are served via server-side rendering, with default response compression. */
  fetch: (request: Request) => Promise<Response>;
  /** Wait for the `waitUntil` background task (e.g. ISR re-render) to complete when shutting down the server. */
  drain: () => Promise<void>;
}

/**
 * Load build artifacts to create a Node.js application with a custom server, e.g., adding WebSocket support.
 *
 * @example
 * ```ts
 * import { getRequestListener } from '@hono/node-server';
 * import { createApp } from '@mantou/gemkit/node';
 *
 * const app = await createApp();
 * const server = http.createServer(getRequestListener(app.fetch));
 * ```
 */
export async function createApp({
  root = process.cwd(),
  origin,
  isrStore,
  compress = true,
}: AppOptions = {}): Promise<App> {
  const distDir = path.join(root, 'dist');
  const { renderer, template } = await loadRenderer(distDir);
  const { webDir, cacheDir } = getDistPaths(distDir);
  const handler = createFetchHandler(renderer, template, { origin, isrStore: isrStore || createFsStore(cacheDir) });
  const serveFile = await createStaticHandler(webDir);
  return {
    async fetch(request) {
      const url = new URL(request.url);
      // Pages and data requests with query parameters do not use prerendered files
      const file = isQueryRequest(url) ? undefined : await serveFile(request, url);
      if (file) return file;
      const response = await handler(request, nodePlatform);
      return compress ? compressResponse(request, response) : response;
    },
    drain,
  };
}

// The maximum wait time for requests and background tasks to complete when shutting down the server
const SHUTDOWN_TIMEOUT = 30_000;

export interface StartOptions extends AppOptions {
  /** Defaults to reading the environment variable `PORT`; falls back to `3000` if not set. */
  port?: number;
  /** Address to listen on; defaults to reading the `HOST` environment variable, otherwise listens on all addresses. */
  host?: string;
}

/**
 * `gemkit start`: Starts the Node.js server. Stops accepting new connections upon receiving `SIGTERM` or `SIGINT`.
 * Wait for ongoing requests and background tasks to complete. Close all connections after timeout.
 * Process exits when no other tasks are running (e.g., no application database connections are open).
 */
export async function start({
  port = Number(process.env.PORT) || 3000,
  host = process.env.HOST,
  origin = process.env.ORIGIN,
  ...options
}: StartOptions = {}) {
  const app = await createApp({ origin, ...options });
  const server = serveNode({ fetch: app.fetch, port, hostname: host }, (info) =>
    console.log(`gemkit: listening on http://${host || 'localhost'}:${info.port}/`),
  );
  const shutdown = async () => {
    console.log('gemkit: shutting down');
    setTimeout(() => 'closeAllConnections' in server && server.closeAllConnections(), SHUTDOWN_TIMEOUT).unref();
    await new Promise((resolve) => server.close(resolve));
    await app.drain();
  };
  // Handle only once. Exit immediately upon pressing Ctrl+C a second time.
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return server;
}
