// Client retrieves HTML of purely server-side elements on the page

import { history } from '@mantou/gem';

import {
  checkVersion,
  getFileUrl,
  getHistoryEntry,
  Outdated,
  prefetchRequest,
  reload,
  takePrefetched,
  updateHistoryEntry,
} from './cache';
import { ELEMENT_PATH, ELEMENTS_FILE, REDIRECT_HEADER } from './constants';
import { Redirect } from './error';
import { navigate } from './navigation';
import type { ElementsFile, ElementsResult, ServerElementParams } from './types';

// HTML for server-only elements in a page. Shared single request among all elements in the same page
let elementsRequest: { url: string; promise: Promise<Record<string, string>> } | undefined;

// Merge server-rendered elements into a single request within the same rendering round.
let renderBatch: { url: string; elements: ServerElementParams[]; promise: Promise<string[]> } | undefined;

function renderElement(url: string, element: ServerElementParams) {
  if (renderBatch?.url !== url) {
    const batch = { url, elements: [] as ServerElementParams[], promise: Promise.resolve([] as string[]) };
    // Request only after all elements in the round have been added.
    batch.promise = Promise.resolve().then(async () => {
      if (renderBatch === batch) renderBatch = undefined;
      const res = await fetch(ELEMENT_PATH, {
        method: 'POST',
        body: JSON.stringify({ url, elements: batch.elements }),
      });
      if (!res.ok) throw new Error(`gemkit: failed to render server elements of \`${url}\``);
      // Redirects within `handle`, for example, if not logged in
      const redirectTo = res.headers.get(REDIRECT_HEADER);
      if (redirectTo) {
        navigate(redirectTo, { replace: true });
        throw new Redirect(302, redirectTo);
      }
      const { html, version }: ElementsResult = await res.json();
      checkVersion(version);
      return html!;
    });
    renderBatch = batch;
  }
  const index = renderBatch.elements.push(element) - 1;
  return renderBatch.promise.then((list) => list[index]);
}

async function fetchElements(url: string) {
  const res = await fetch(url);
  if (!res.ok) return {};
  const { elements, version }: ElementsFile = await res.json();
  checkVersion(version);
  return elements;
}

// HTML files for server-only elements in the page are generated during prerendering, determined at build time.
const hasElementsFile = process.env.GEMKIT_PRERENDER !== 'false';

/** Prefetch HTML of purely server-side elements in a page */
export function prefetchElements(path: string, search: string) {
  if (!hasElementsFile) return;
  const url = getFileUrl(path, search, ELEMENTS_FILE);
  prefetchRequest(url, () => fetchElements(url));
}

/** Retrieve HTML of server-only elements on the current page, callable during navigation to execute in parallel with page modules and data. Returns empty if no prerendering has occurred. */
export function loadPageElements() {
  if (!hasElementsFile) return Promise.resolve({} as Record<string, string>);
  const url = getFileUrl(history.getParams().path, location.search, ELEMENTS_FILE);
  if (elementsRequest?.url !== url) {
    const promise: Promise<Record<string, string>> = takePrefetched(url) || fetchElements(url);
    // Navigation always requests this resource. Skip it for pages without server-only elements.
    promise.catch(() => {});
    elementsRequest = { url, promise };
  }
  return elementsRequest.promise;
}

/**
 * When the client retrieves HTML for server-only elements or delayed view elements, it first retrieves from the prerendered `__elements.json`.
 * No when (e.g., no prerendering or elements appearing after interaction), server-side rendering request is not available during static hosting.
 */
export async function loadServerElement(
  key: string,
  tag: string,
  attrs: ServerElementParams['attrs'],
  props: ServerElementParams['props'],
) {
  const historyKey = history.currentKey;
  // Use leave HTML when advancing or retreating.
  const cached = getHistoryEntry(historyKey)?.elements[key];
  if (cached !== undefined) return cached;
  const pageUrl = location.pathname + location.search;
  let html: string;
  try {
    html = (await loadPageElements())[key] ?? (await renderElement(pageUrl, { tag, attrs, props }));
  } catch (err) {
    // Cannot embed new version HTML into an old page.
    if (err instanceof Outdated) return reload();
    throw err;
  }
  updateHistoryEntry(historyKey, (entry) => {
    entry.elements[key] = html;
  });
  return html;
}
