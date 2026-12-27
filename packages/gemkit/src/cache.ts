// Client retrieves and caches data from the server: data rendered on the server, prefetch requests, cached history, and data files

import { getUrlBarPath, history } from '@mantou/gem';

import { DATA_SCRIPT_ID, getDataPath, trimTrailingSlash } from './constants';
import { notFound, Redirect } from './error';
import type { ssrData } from './request';
import type { DataFile, RouteData, RouteDataFile } from './types';

declare const __webpack_hash__: string;

/** Client build hash. Server-rendered content includes version hashes generated during build, absent in development and testing environments. */
const clientVersion = typeof __webpack_hash__ === 'string' ? __webpack_hash__ : undefined;

/** The server-side content comes from the version after redeployment. The code for the current page is outdated. */
export class Outdated {}

/** Throw `Outdated` when the server-side content and client-side code are from different versions. No version is defined for the server during development. */
export function checkVersion(version?: string) {
  if (version && version !== clientVersion) throw new Outdated();
}

/**
 * Reload the current address, load the new version of code and content, return a Promise that does not resolve, and interrupt rendering.
 * The address is already the target address during navigation.
 */
export function reload(): Promise<never> {
  location.reload();
  return new Promise(() => {});
}

/** After redeployment, the old chunk no longer exists, or the server's content comes from the new version. */
export const isOutdated = (err: unknown) =>
  err instanceof Outdated ||
  (err as Error)?.name === 'ChunkLoadError' ||
  (err as { code?: string })?.code === 'CSS_CHUNK_LOAD_FAILED';

let ssrResult: typeof ssrData.current | null | undefined;

/** The data output during server-side rendering is used only during hydration. */
function getSSRResult() {
  if (ssrResult === undefined) {
    const script = document.getElementById(DATA_SCRIPT_ID);
    script?.remove();
    ssrResult = script ? JSON.parse(script.textContent!) : null;
  }
  return ssrResult;
}

/** Reads data output during server-side rendering, used only during hydration, with each element used exactly once. */
export function takeSSRData(path: string, tag: string) {
  const ssrResult = getSSRResult();
  if (!ssrResult || ssrResult.path !== path || !(tag in ssrResult.data)) return;
  const data = ssrResult.data[tag];
  delete ssrResult.data[tag];
  return { data };
}

/** Routes that fail during server-side rendering directly render an error page during hydration. */
export const takeSSRError = (path: string) => (getSSRResult()?.path === path ? ssrResult!.error : undefined);

// The result of pre-fetching remains valid during this period.
const PREFETCH_TTL = 30_000;

// Prefetched requests, key is URL. Used only once during navigation to avoid using stale data
const prefetched = new Map<string, { time: number; promise: Promise<any> }>();

export function prefetchRequest(url: string, request: () => Promise<unknown>) {
  const now = Date.now();
  for (const [key, { time }] of prefetched) {
    if (now - time >= PREFETCH_TTL) prefetched.delete(key);
  }
  if (prefetched.has(url)) return;
  const promise = request();
  // Ignore errors for unused prefetches
  promise.catch(() => {});
  prefetched.set(url, { time: now, promise });
}

export function takePrefetched<T>(url: string): Promise<T> | undefined {
  const item = prefetched.get(url);
  prefetched.delete(url);
  if (item && Date.now() - item.time < PREFETCH_TTL) return item.promise;
}

// Maximum number of cached history records
const HISTORY_CACHE_SIZE = 50;

/** History record of the state at the time of leaving; `data` contains layout and page data, `key` is the tab name, and `elements` is the HTML of server-only elements. */
type HistoryEntry = { data: RouteData; elements: Record<string, string> };

// Restore history on forward/back navigation, revert to previous state on leave, no further requests. Key is the history key. Always re-request when navigating to a new history entry.
const historyCache = new Map<string, HistoryEntry>();

/** Cache for historical records, defaulting to current historical records */
export const getHistoryEntry = (key = history.currentKey) => historyCache.get(key);

/** Update the cache of history records, where `key` represents the history at the time loading began. During loading, navigation may have occurred, so only retain the most recently updated history records. */
export function updateHistoryEntry(key: string, update: (entry: HistoryEntry) => void) {
  const entry = historyCache.get(key) || { data: {}, elements: {} };
  update(entry);
  historyCache.delete(key);
  historyCache.set(key, entry);
  if (historyCache.size > HISTORY_CACHE_SIZE) historyCache.delete(historyCache.keys().next().value!);
}

/** Cache layout or page data from history records */
export function cacheHistoryData(key: string, tag: string, data: unknown) {
  updateHistoryEntry(key, (entry) => {
    entry.data[tag] = data;
  });
}

/** Page path (excluding language prefix) corresponding data file URL */
export const getFileUrl = (path: string, search: string, file?: string) =>
  getDataPath(trimTrailingSlash(getUrlBarPath(path)), file) + search;

/** Retrieve page data file. During static hosting, pages without prerendering and without a matching route return 404, just like missing routes. */
export async function fetchData(url: string, path: string): Promise<RouteDataFile> {
  const res = await fetch(url);
  if (res.status === 404) notFound();
  if (!res.ok) throw new Error(`gemkit: failed to load data of \`${path}\``);
  const file: DataFile = await res.json();
  checkVersion(file.version);
  // Defer redirects from server loaders until navigation consumes the prefetched data.
  if ('redirect' in file) throw new Redirect(302, file.redirect);
  return file;
}

/** Prefetch page server-side data */
export function prefetchServerData(path: string, search: string) {
  const url = getFileUrl(path, search);
  prefetchRequest(url, () => fetchData(url, path));
}

/** Fetch server-side data when client navigates a page, preferring pre-fetched requests */
export function fetchServerData(path: string, search: string) {
  const url = getFileUrl(path, search);
  return (takePrefetched<RouteDataFile>(url) || fetchData(url, path)).catch((err) => {
    // New version data cannot be used for rendering old pages.
    if (err instanceof Outdated) return reload();
    throw err;
  });
}

/** The preloaded results and historical cache are no longer used, for example, after data modification or login. */
export function clearClientCache() {
  prefetched.clear();
  historyCache.clear();
}
