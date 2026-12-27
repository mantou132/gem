import path from 'node:path';

import {
  DATA_FILE,
  ELEMENT_PATH,
  ELEMENTS_FILE,
  escapeHtml,
  getDataPath,
  HTML_TYPE,
  trimTrailingSlash,
} from './constants';
import type { Renderer } from './server';
import type { DataFile, ElementsFile, Platform, PlatformContext, PlatformEnv } from './types';

/** Server-side build creates the renderer, passing the custom adapter's `createHandler` unchanged to `createFetchHandler`, without using its members. */
export type { Renderer };

/** Page data and requests for server-side elements within the page */
export const isDataRequest = (pathname: string) =>
  pathname.endsWith(`/${DATA_FILE}`) || pathname.endsWith(`/${ELEMENTS_FILE}`);

/**
 * Pages and data requests with query parameters do not use prerendered files, so the `load` result may differ from the prerendered output.
 * For example, reading `url.searchParams`. Other files (e.g., `app.js?v=1`) are unaffected.
 */
export const isQueryRequest = ({ pathname, search }: URL) =>
  !!search && (isDataRequest(pathname) || !path.extname(pathname));

/** The form is submitted to the `actions` on the page at `<page path>?/<name>`, where some platforms (e.g. Vercel) encode `/` as `%2F`. */
export const isActionRequest = (method: string, search: string) => method === 'POST' && /^\?(\/|%2F)/i.test(search);

/** Platform context for Node.js runtime (`gemkit start`, Vercel, Netlify), where environment variables are accessible via `process.env` */
export const createNodePlatform = (ctx: PlatformContext): Platform => ({
  env: process.env as unknown as PlatformEnv,
  ctx,
});

/** `platform` represents the environment and context of the deployment platform; `load`, actions, API routes, and others are accessed through `RequestEvent`. */
export type Handler = ((request: Request, platform?: Platform) => Promise<Response>) & {
  /** Path matching API route, used by the development server to determine whether to handle a request */
  isEndpoint: (pathname: string) => boolean;
};

/** Storage of ISRs, where the key is the path of a page or data file, such as `/blog/index.html` or `/blog/__data.json` */
export interface IsrStore {
  /** Content and write timestamp in milliseconds, or `undefined` if absent. */
  get(file: string): Promise<{ content: string; time: number } | undefined>;
  set(files: Map<string, string>): Promise<unknown>;
  delete(files: string[]): Promise<unknown>;
}

export interface HandlerOptions {
  /** Read prerendered file; return `undefined` if not found; optional when the platform serves static files first. */
  readStatic?: (file: string) => Promise<string | undefined>;
  /** Page rendering after setting `revalidate` is saved here. */
  isrStore?: IsrStore;
  /**
   * Pages with `revalidate` set are cached by the platform's CDN and return CDN caching response headers.
   * CDN should support `stale-while-revalidate`, replacing `isrStore`
   */
  cdnCache?: (revalidate: number) => [name: string, value: string];
  /**
   * The origin of the website, for example `https://example.com`, set when deployed behind a reverse proxy.
   * Otherwise, use the `Host` request header and the connected protocol. For `load`'s `url`, cookie's `Secure`, and same-origin checks, use it.
   */
  origin?: string;
}

/** The browser allows cross-site direct submissions (without preflight) for certain request body types. The API route rejects such cross-site requests. */
const FORM_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'];

const isFormRequest = (request: Request) => {
  if (request.method === 'GET' || request.method === 'HEAD') return false;
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  return !!type && FORM_TYPES.includes(type);
};

/**
 * For form submissions or server-only element requests from other websites (CSRF), prefer using the browser's `Sec-Fetch-Site`.
 * The protocol in the requested URL after reverse proxy may differ from that in the browser, so only compare the `Origin`'s host.
 */
function isCrossSite(request: Request, url: URL) {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site !== 'same-origin';
  const origin = request.headers.get('origin');
  return !!origin && new URL(origin).host !== url.host;
}

/** The requested `Host` header and the connected protocol are untrusted; for example, the protocol behind a reverse proxy is always `http:`; use the configured origin. */
export function withOrigin(request: Request, origin: string) {
  const { pathname, search } = new URL(request.url);
  return new Request(`${origin}${pathname}${search}`, request);
}

/** The requested page path and its corresponding file, for example `/blog/__data.json` maps to `/blog` and `/blog/__data.json` */
function getPageFile(pathname: string) {
  if (!isDataRequest(pathname)) {
    const page = trimTrailingSlash(pathname);
    return { page, file: path.posix.join(page, 'index.html') };
  }
  return { page: pathname.slice(0, pathname.lastIndexOf('/')) || '/', file: pathname };
}

/** `head` is executed before the `<meta>` redirect, for example, selecting a language script when no language prefix is present. */
function getRedirectHtml(location: string, head = '') {
  const url = escapeHtml(location);
  return `<!doctype html><meta charset="utf-8"><title>Redirecting</title>${head}<meta http-equiv="refresh" content="0; url=${url}"><link rel="canonical" href="${url}">\n`;
}

/**
 * Prerenders the page and returns a status code and a file (path and content) to be written. Returns `undefined` if prerendering is not possible.
 * Used during build time and ISR; ISR has platform context. Prerendered files lack response headers
 *
 * Static hosting cannot handle redirects. Pages use `<meta>` tags for redirection, and client navigation retrieves the redirect URL from data files.
 */
export async function prerenderPage(renderer: Renderer, template: string, pathname: string, platform?: Platform) {
  const serverElements = new Map<string, string>();
  const response = await renderer.prerenderDocument(template, pathname, { serverElements, platform });
  if (!response) return;
  const files = new Map<string, string>();
  const location = response.headers.get('location');
  if (location) {
    files.set(path.posix.join(pathname, 'index.html'), getRedirectHtml(location, await response.text()));
    files.set(
      getDataPath(pathname),
      JSON.stringify({ redirect: location, version: renderer.version } satisfies DataFile),
    );
    return { status: response.status, files };
  }
  files.set(path.posix.join(pathname, 'index.html'), await response.text());
  // Client navigation always requests this file, so emit it even when there are no server-only elements.
  const elements: ElementsFile = { elements: Object.fromEntries(serverElements), version: renderer.version };
  files.set(getDataPath(pathname, ELEMENTS_FILE), JSON.stringify(elements));
  // Data used for client navigation
  if (renderer.hasServerData(pathname)) {
    const dataPath = getDataPath(pathname);
    files.set(dataPath, await (await renderer.loadData(dataPath, platform)).text());
  }
  return { status: response.status, files };
}

/**
 * Incremental Static Regeneration (ISR): On the first request, a page is prerendered and stored in `store` if `revalidate` is set.
 * After expiration, return the old content first, then re-render in the background. The same page is rendered only once.
 * Same as prerendering conditions: do not cache if prerendering is not possible or if the render result is not 200 (e.g., redirect, error). Fall back to server-side rendering.
 */
function createIsr(renderer: Renderer, template: string, store: IsrStore) {
  const pending = new Map<string, Promise<Map<string, string> | undefined>>();
  const regenerate = (page: string, platform?: Platform) => {
    let promise = pending.get(page);
    if (!promise) {
      promise = (async () => {
        const result = await prerenderPage(renderer, template, page, platform);
        if (result?.status !== 200) return;
        await store.set(result.files);
        return result.files;
      })().finally(() => pending.delete(page));
      pending.set(page, promise);
    }
    return promise;
  };
  renderer.setRevalidateHandler((page) =>
    store.delete([path.posix.join(page, 'index.html'), getDataPath(page), getDataPath(page, ELEMENTS_FILE)]),
  );
  /** Page or data file contents, or `undefined` if ISR is disabled or the response cannot be cached. */
  return async (pathname: string, platform?: Platform) => {
    const { page, file } = getPageFile(pathname);
    const revalidate = await renderer.getRevalidate(page);
    if (revalidate === undefined) return;
    const cached = await store.get(file);
    // Render error page on render failure and pass it to `handleError`
    if (!cached) return (await regenerate(page, platform).catch(() => undefined))?.get(file);
    // Return old content first, then re-render in the background.
    if (Date.now() - cached.time > revalidate * 1000) {
      const task = regenerate(page, platform).catch((err) => console.error(err));
      platform?.ctx.waitUntil(task);
    }
    return cached.content;
  };
}

/**
 * Handle page, page data, form submissions, server-only elements, and API route requests. Prefer prerendered files when using `readStatic`.
 * Like statically generated files provided by files and platforms, these are not processed by `handle`.
 */
export function createFetchHandler(
  renderer: Renderer,
  template: string,
  { readStatic, isrStore, cdnCache, origin }: HandlerOptions = {},
): Handler {
  const trustedOrigin = origin && new URL(origin).origin;
  const readIsr = isrStore ? createIsr(renderer, template, isrStore) : undefined;
  // Requests with query parameters do not use prerendering or ISR.
  const readPrerendered = async (url: URL, platform?: Platform) => {
    if (isQueryRequest(url)) return;
    return (await readStatic?.(getPageFile(url.pathname).file)) || readIsr?.(url.pathname, platform);
  };
  // Shared cache cannot cache responses that vary by user (set with `Cache-Control: private`).
  const setCdnCache = async ({ pathname }: URL, response: Response) => {
    if (!cdnCache || response.status !== 200 || response.headers.has('cache-control')) return response;
    const revalidate = await renderer.getRevalidate(getPageFile(pathname).page);
    if (revalidate !== undefined) response.headers.set(...cdnCache(revalidate));
    return response;
  };
  const handler = async (input: Request, platform?: Platform) => {
    const request = trustedOrigin ? withOrigin(input, trustedOrigin) : input;
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === ELEMENT_PATH) {
      if (isCrossSite(request, url)) return new Response(null, { status: 403 });
      return renderer.renderElements(request, platform);
    }
    if (renderer.matchEndpoint(pathname)) {
      // CORS-protected JSON requests require preflight; requests without an `Origin` (e.g. webhook) are exempt.
      if (isFormRequest(request) && isCrossSite(request, url)) return new Response(null, { status: 403 });
      return renderer.runEndpoint(request, platform);
    }
    if (isActionRequest(request.method, url.search)) {
      if (isCrossSite(request, url)) return new Response(null, { status: 403 });
      return renderer.runAction(template, request, platform);
    }
    if (isDataRequest(pathname)) {
      const body = await readPrerendered(url, platform);
      if (body) return new Response(body, { headers: { 'content-type': 'application/json' } });
      // Client-side renders pages using `ELEMENT_PATH` without prerendering; when prerendering is enabled, navigation always triggers a request to avoid 404 errors.
      if (pathname.endsWith(ELEMENTS_FILE)) {
        return setCdnCache(url, Response.json({ elements: {}, version: renderer.version } satisfies ElementsFile));
      }
      return setCdnCache(url, await renderer.loadData(request, platform));
    }
    const body = await readPrerendered(url, platform);
    if (body) return new Response(body, { headers: { 'content-type': HTML_TYPE } });
    return setCdnCache(url, await renderer.renderDocument(template, request, { platform }));
  };
  return Object.assign(handler, { isEndpoint: (pathname: string) => !!renderer.matchEndpoint(pathname) });
}
