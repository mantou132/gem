// https://github.com/WICG/navigation-api#stakeholder-feedback

import { getRequestValue, isolate } from './server';
import { connect, createStore } from './store';
import { absoluteLocation, cleanObject, createPath, GemError, QueryString } from './utils';

const nativeHistory = globalThis.history;
const nativePushState: typeof nativeHistory.pushState = nativeHistory.pushState.bind(nativeHistory);
const nativeReplaceState: typeof nativeHistory.replaceState = nativeHistory.replaceState.bind(nativeHistory);

let key = 0;
const getKey = () => `${performance.now()}-${++key}`;

export interface HistoryState {
  $hasCloseHandle: boolean;
  $hasOpenHandle: boolean;
  $hasShouldCloseHandle: boolean;
  $key: string;
  [index: string]: any;
}

const store = createStore<HistoryState>({
  $hasCloseHandle: false,
  $hasOpenHandle: false,
  $hasShouldCloseHandle: false,
  $key: '',
});

export interface UpdateHistoryParams {
  title?: string;
  path?: string; // Excludes basePath. Only the root retains a trailing slash.
  query?: string | QueryString; // Includes the leading `?`.
  hash?: string; // Includes the leading `#` and remains unencoded for comparison.
  // State that does not appear in the URL.
  open?: () => void; // Runs on forward navigation.
  close?: () => void; // Runs on back navigation.
  shouldClose?: () => boolean; // Return false to cancel closing and restore the history entry.
  data?: any; // Equivalent to history.state.
}

type HistoryParams = Omit<UpdateHistoryParams, 'query'> & {
  title: string;
  path: string;
  query: QueryString;
  hash: string;
};

const globalParamsMap = new Map<string, HistoryParams>();
// SSR starts each request with a copy of the global history entries.
// Copy each entry as well as the map because operations such as setting basePath mutate entries in place.
const copyParamsMap = () => new Map([...globalParamsMap].map(([k, v]) => [k, { ...v }]));
const getParamsMap = () => getRequestValue(globalParamsMap, copyParamsMap);

// Reserve these keys for internal history state.
const internalStateKeys = ['$key', '$hasCloseHandle', '$hasOpenHandle', '$hasShouldCloseHandle'] as const;

function validData(data: any) {
  if (store.$key === data?.$key) return;
  for (const key of internalStateKeys) {
    if (data?.[key]) throw new GemError(`\`${key}\` is not allowed`);
  }
}

// Map application paths to browser paths within the deployment base path. Each SSR request has its own transform.
export interface PathTransform {
  encode(path: string): string;
  decode(pathname: string): string;
}

const paths = isolate<{ transform?: PathTransform }>({});

export function setPathTransform(transform: PathTransform) {
  paths.transform = transform;
}

export function getUrlBarPath(path: string) {
  return gemHistory.basePath + (paths.transform?.encode(path) ?? path);
}

export function getInternalPath(pathname: string) {
  const { basePath } = gemHistory;
  const path =
    pathname === basePath ? '/' : pathname.startsWith(basePath + '/') ? pathname.slice(basePath.length) : pathname;
  return paths.transform?.decode(path) ?? path;
}

export type HistoryNavigationType = 'push' | 'replace' | 'traverse';

// Switch to the new history state
function changeState(state: HistoryState, type: HistoryNavigationType) {
  gemHistory.dispatchEvent(new CustomEvent('beforechange', { detail: type }));
  cleanObject(store);
  store(state);
}

function normalizeParams(params: UpdateHistoryParams): HistoryParams {
  const current =
    gemHistory.getParams() ||
    ({ path: getInternalPath(location.pathname), query: new QueryString(), title: document.title } as HistoryParams);
  // No path provided. Using current path
  const path = params.path ? absoluteLocation(current.path, params.path) : getInternalPath(location.pathname);
  // Use current search when neither query nor path is provided.
  const newQueryObject = new QueryString(params.query ?? (params.path ? '' : location.search));
  const queryChanged = String(newQueryObject) !== String(current.query);
  const query = queryChanged ? newQueryObject : current.query;
  const urlChanged = path !== current.path || queryChanged;
  // Use the current title when neither a title is provided nor the URL is changed.
  // Avoid document.title because it may already include formatting such as a site name suffix.
  const title = params.title || (urlChanged ? '' : current.title);
  const statusChanged = params.close || params.data || params.open || params.shouldClose;
  // Use current hash when no hash is provided and URL is not modified, except for state updates.
  const hash = decodeURIComponent(params.hash ?? (!urlChanged && statusChanged ? location.hash : ''));
  return { ...params, title, path, query, hash };
}

function updateHistory(p: UpdateHistoryParams, native: typeof nativeHistory.pushState) {
  validData(p.data);
  const params = normalizeParams(p);
  const { title, path, query, hash, close, open, shouldClose, data } = params;
  const state: HistoryState = {
    $hasCloseHandle: !!close,
    $hasOpenHandle: !!open,
    $hasShouldCloseHandle: !!shouldClose,
    $key: getKey(),
    $title: title,
    ...data,
  };
  getParamsMap().set(state.$key, params);
  changeState(state, native === nativeReplaceState ? 'replace' : 'push');
  const url = getUrlBarPath(path) + new QueryString(query) + hash;
  const prevHash = decodeURIComponent(location.hash);
  native(state, title, url);
  if (prevHash !== hash) dispatchEvent(new CustomEvent('hashchange'));
}

// Caller is unaware of basePath when switching frameworks.
function updateHistoryByNative(
  data: any,
  title: string,
  originUrl: string | URL | null | undefined,
  native: typeof nativeHistory.pushState,
) {
  const { pathname, search, hash } =
    originUrl == null || originUrl === '' ? location : new URL(originUrl, location.href);
  updateHistory({ path: pathname, query: search, hash, title, data }, native);
}

const gemBasePathStore = createStore({
  basePath: '',
});

class GemHistory extends EventTarget {
  get store() {
    return store;
  }
  get currentKey() {
    return store.$key;
  }
  get basePath() {
    return gemBasePathStore.basePath;
  }
  set basePath(basePath: string) {
    // Set during application initialization
    gemBasePathStore({ basePath });
    // ui will only update after paramsMap is updated
    Object.assign(this.getParams(), { path: getInternalPath(location.pathname) });
  }
  getParams() {
    return getParamsMap().get(store.$key)!;
  }
  updateParams(params: UpdateHistoryParams) {
    Object.assign(this.getParams(), params);
    store();
  }
  push(params: UpdateHistoryParams) {
    updateHistory(params, nativePushState);
  }
  replace(params: UpdateHistoryParams) {
    updateHistory(params, nativeReplaceState);
  }
  pushIgnoreCloseHandle(params: UpdateHistoryParams) {
    if (store.$hasCloseHandle) {
      this.getParams()?.close?.();
      this.replace(params);
    } else {
      this.push(params);
    }
  }
  forward() {
    nativeHistory.forward();
  }
  back() {
    nativeHistory.back();
  }
}

// `<gem-**>` reads and writes parent app `basePath` only
const gemHistory = new GemHistory();

const gemTitleStore = createStore({ defaultTitle: document.title, url: '', title: '' });

const HISTORY = { history: gemHistory, titleStore: gemTitleStore, basePathStore: gemBasePathStore };

declare global {
  var _GEMHISTORY: typeof HISTORY | undefined;
}

if (!globalThis._GEMHISTORY) {
  globalThis._GEMHISTORY = HISTORY;

  nativeHistory.pushState = (state: any, title: string, path?: string | URL | null) => {
    updateHistoryByNative(state, title, path, nativePushState);
  };

  nativeHistory.replaceState = (state: any, title: string, path?: string | URL | null) => {
    updateHistoryByNative(state, title, path, nativeReplaceState);
  };

  // Click `<a>`
  addEventListener('hashchange', ({ isTrusted }) => {
    if (isTrusted) {
      gemHistory.replace({ hash: location.hash });
    }
  });

  if (!nativeHistory.state) {
    // Initialize historyState
    const { protocol, pathname, search, hash } = location;
    // Support `import` in `data:` and `blob:` URLs.
    if (protocol.startsWith('http') || protocol.startsWith('tauri'))
      gemHistory.replace({ path: pathname, query: search, hash });
  } else if (nativeHistory.state.$hasCloseHandle) {
    store(nativeHistory.state);
    const params = normalizeParams({ title: document.title });
    getParamsMap().set(store.$key, params);
    // Pages with a handle for the back button require clearing the back button handler upon refresh.
    gemHistory.back();
  } else {
    // Normal ordinary refresh with gem history, store params
    const params = normalizeParams({ title: document.title, hash: location.hash });
    store({
      $key: getKey(),
      ...(nativeHistory.state || {}),
    });
    getParamsMap().set(store.$key, params);
  }

  connect(gemTitleStore, () => {
    const params = gemHistory.getParams();
    if (params) {
      params.title = gemTitleStore.title;
    }
  });

  connect(store, () => {
    const { title } = gemHistory.getParams();
    if (title !== gemTitleStore.title) {
      gemTitleStore({ title });
    }
  });

  /**
   * Indicates a navigation is in progress within the popstate handler
   */
  let navigating = false;
  addEventListener('popstate', (event) => {
    const newState = event.state as HistoryState | null;
    if (!newState?.$key) {
      // For example, as a host app for another framework's app.
      return;
    }
    if (navigating) {
      navigating = false;
      return;
    }

    // Handle forward or back
    // replace will not trigger

    // Refresh then navigate requires constructing params from the current state.
    // Theoretically, an event handler should not appear in this historical record.
    // The sub-app navigation also needs to construct params from state.
    if (!getParamsMap().has(newState.$key)) {
      const { pathname, search, hash } = location;
      getParamsMap().set(newState.$key, {
        path: getInternalPath(pathname),
        query: new QueryString(search),
        hash: decodeURIComponent(hash),
        title: gemTitleStore.title || newState.$title, // document.title still refers to the previous page.
        data: newState,
      });
    }

    // historyItem before URL change
    const prevState = store;
    const isForward = parseFloat(newState.$key) > parseFloat(prevState.$key);
    if (isForward && newState.$hasOpenHandle) {
      // On modal dismissal via return key, it can be re-opened via forward key.
      // Fails after refresh: after refresh, historyItem contains only the url
      // Works within child apps.
      getParamsMap().get(newState.$key)?.open?.();
    } else if (prevState.$hasCloseHandle) {
      const prevParams = getParamsMap().get(prevState.$key);
      const closeHandle = prevParams?.close;
      const shouldCloseHandle = prevParams?.shouldClose;
      const notAllowClose = shouldCloseHandle && !shouldCloseHandle();
      if (notAllowClose) {
        navigating = true;
        gemHistory.forward(); // Will re-trigger popstate
        return; // The history record stack position remains unchanged. No need for subsequent updateStore
      } else {
        // Handle the back key event
        if (closeHandle) {
          closeHandle();
        } else if (newState.$hasCloseHandle) {
          // Pages with a modal will trigger a back action, executing popstate upon refresh.
          // If it's a secondary modal page refresh
          // Then another back is required.
          // !!! Incomplete: Tier-3 modal does not support returning to the initial page upon page refresh
          navigating = true;
          gemHistory.back();
        }
      }
    }

    changeState(newState, 'traverse');
  });
}

const { history, titleStore, basePathStore } = globalThis._GEMHISTORY;

export { basePathStore, history, titleStore };

// Members in params are not validated.
export interface RouteOptions extends Omit<UpdateHistoryParams, 'path'> {
  params?: Record<string, string>;
}

export function createHistoryParams(
  route: { pattern: string },
  { params, ...options }: RouteOptions = {},
): UpdateHistoryParams {
  return { ...options, path: createPath(route.pattern, params) };
}
