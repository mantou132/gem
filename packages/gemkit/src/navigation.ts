import {
  connect,
  createStore,
  getInternalPath,
  getUrlBarPath,
  history,
  QueryString,
  setPathTransform,
  titleStore,
} from '@mantou/gem';
import { I18n } from '@mantou/gem/helper/i18n';
import { isolate, isServer } from '@mantou/gem/lib/server';
import { waitServerElements } from '@mantou/gem-ssr/decorators';

import {
  cacheHistoryData,
  clearClientCache,
  fetchServerData,
  getHistoryEntry,
  isOutdated,
  reload,
  takeSSRData,
  takeSSRError,
} from './cache';
import { getActionName } from './constants';
import { loadPageElements } from './elements';
import { type ActionFailure, type ErrorData, HttpError, Redirect, type RouteError } from './error';
import { getSeoLinks, type Meta, updateHead, updateSeoLinks } from './head';
import { localizePath, saveLanguage, splitLanguage } from './i18n';
import { getPageOptions, type Params } from './page';
import { requestState, runServerLoad, setSSRData, setSSRError, setSSRReady, toRouteError } from './request';
import { errorPage, hasServerLoad, type MatchedRoute, matchRoutes, type RouteInfo } from './route';
import type { ActionResult, Jsonify, RouteDataFile } from './types';

/**
 * Tracks pending navigation until the page or error page renders.
 * Use this state for progress indicators during navigation, form submissions, and reloads after `invalidate()`.
 *
 * @example
 * ```ts
 * @connectStore(navigationStore)
 * class MyLayoutElement extends GemElement {
 *   @template()
 *   #content = () => html`<progress v-if=${navigationStore.pending}></progress><gemkit-outlet></gemkit-outlet>`;
 * }
 * ```
 */
export const navigationStore = createStore({ pending: false });

/**
 * The displayed route. Its `path` excludes the locale prefix, and `params` contains the page parameters.
 * Commit the layout and page together after all loaders finish. SSR scopes the store to the request.
 * Use this store for layout content such as sidebars so it stays in sync with the visible page while the next route loads.
 *
 * @example
 * ```ts
 * @connectStore(routeStore)
 * class MyLayoutElement extends GemElement {
 *   @template()
 *   #content = () => html`<aside v-if=${routeStore.path !== '/'}></aside><gemkit-outlet></gemkit-outlet>`;
 * }
 * ```
 */
export const routeStore = createStore({ path: '', query: new QueryString(), params: {} as Params });

/**
 * The last submitted action name and its success or failure result.
 * For failed native submissions, populate the store before SSR so the page can display errors without JavaScript.
 * On the client, `submitAction` updates the store. Navigating to a different page clears it.
 *
 * Successful native submissions redirect back to the page and leave the result empty.
 * Use `formActions` to access the typed result for each action.
 *
 * @example
 * ```ts
 * const { login } = formActions<FormActions>();
 *
 * @connectStore(actionStore)
 * class LoginPage extends GemElement {
 *   #content = () => html`<p v-if=${login.result?.type === 'failure'}>${login.result?.data.error}</p>`;
 * }
 * ```
 */
export const actionStore = createStore<{ name?: string; result?: SettledActionResult }>({}, 'gemkit-action');

type SettledActionResult<S = unknown, F = unknown> = Extract<ActionResult<S, F>, { type: 'success' | 'failure' }>;

const clearActionStore = () => {
  if (actionStore.name !== undefined) actionStore({ name: undefined, result: undefined });
};

/** The result of loading a single route layer (layout, page, or error page); `params` are the element's parameters. */
interface RouteResult {
  info: RouteInfo;
  cls: CustomElementConstructor;
  params: Params;
  data: unknown;
  title?: string;
  meta: Meta;
  jsonLd?: string;
  headRevision: number;
}

// Keep the active routes and their committed path outside the store to avoid synchronizing them.
const committed = isolate<{ path?: string; routes: RouteResult[] }>({ routes: [] });

/** Each outlet renders its own level of the committed route. */
export const getCommittedRoutes = () => committed.routes;

/** Inner routes override meta keys. JSON-LD scripts stay in layout-to-page order. */
export function getRouteHead(path: string) {
  const routes = committed.path === path ? committed.routes : [];
  return {
    meta: Object.fromEntries(routes.flatMap(({ meta }) => Object.entries(meta))),
    jsonLd: routes.flatMap(({ jsonLd }) => jsonLd ?? []),
  };
}

/** The title of the page displayed on screen */
export const getCommittedTitle = () => committed.routes.at(-1)?.title;

/** Reuse committed layout data when navigating between child routes. */
function getReusableLayout(tag: string, params: Params) {
  const route = committed.routes.find(({ info }) => info.tag === tag);
  if (route && JSON.stringify(route.params) === JSON.stringify(params)) return route;
}

/** Navigation requires requesting server data: pages with server `load`, or layouts that cannot reuse data. */
export const needServerData = (routes: MatchedRoute[], invalidate?: boolean) =>
  routes.some(
    ({ info, params }) => hasServerLoad(info) && (!info.layout || invalidate || !getReusableLayout(info.tag, params)),
  );

/** The tag name of the layout containing the outlet, corresponding to the hierarchy in the route. If the layout is not present within it, returns `-1`. */
export function getLevel(owner: string, routes: RouteResult[]) {
  if (!owner) return 0;
  const index = routes.findIndex(({ info }) => info.tag === owner);
  return index === -1 ? -1 : index + 1;
}

type ElementModule = { default: CustomElementConstructor };

type NavigationType = 'push' | 'replace' | 'traverse';

let i18n: RouteI18n<any> | undefined;
const siteUrl = process.env.GEMKIT_SITE;
let localizedPath: (lang: string, path: string) => string;
let split: (pathname: string) => { path: string; lang: string };

export function setI18n(value: RouteI18n<any>, prefixDefault: boolean, usesPrefix?: (path: string) => boolean) {
  i18n = value;
  if (usesPrefix) value.usesLocalePrefix = usesPrefix;
  if (isServer) return;
  connect(value.store, () => {
    headRevision++;
    if (!navigationStore.pending && !pendingLanguageUpdate && !refreshing) {
      refreshing = refreshHead().finally(() => {
        refreshing = undefined;
      });
    }
  });
  const languages = Object.keys(value.resources);
  split = (pathname) => splitLanguage(pathname, languages, value.fallbackLanguage, prefixDefault);
  localizedPath = (lang, path) =>
    value.usesLocalePrefix(path) ? localizePath(lang, path, value.fallbackLanguage, prefixDefault) : path;
  setPathTransform({
    encode: (path) => localizedPath(value.currentLanguage, path),
    decode: (pathname) => split(pathname).path,
  });
  // Gem is initialized before the language module, re-parsing the first record without altering the browser URL.
  const path = getInternalPath(location.pathname);
  history.updateParams({ path });
  routeStore({ path });
}

// The language path requires reloading data. Update existing elements in the same commit to prevent new translations from being paired with outdated data.
let pendingLanguageUpdate: (() => void) | undefined;

function flushLanguageUpdate() {
  const update = pendingLanguageUpdate;
  pendingLanguageUpdate = undefined;
  update?.();
}

export class RouteI18n<T> extends I18n<T> {
  usesLocalePrefix: (path: string) => boolean = () => true;

  protected override scheduleLanguageUpdate(update: () => void) {
    if (!isServer && this === i18n && this.usesLocalePrefix(history.getParams().path)) {
      pendingLanguageUpdate = update;
    } else {
      super.scheduleLanguageUpdate(update);
    }
  }

  override async setLanguage(lang: string, fromHistory = false) {
    const previous = this.currentLanguage;
    const result = await super.setLanguage(lang);
    if (isServer || this !== i18n || previous === lang || this.currentLanguage !== lang) return result;
    const { path, query } = history.getParams();
    const saving = saveLanguage(lang);
    // History is not created when navigating forward or backward, as the address has changed.
    if (fromHistory) {
      await saving;
    } else if (this.usesLocalePrefix(path)) {
      history.push({ path, query, hash: location.hash });
      await Promise.all([saving, startNavigation({ invalidate: true, keepScroll: true })]);
    } else {
      await Promise.all([saving, refreshing]);
    }
    return result;
  }
}

// During server-side rendering, the layout and page components (including error pages), as well as client-rendered routes, are hydrated by the client, loading their modules.
const ssrRoutes = isolate<{ tags: string[] }>({ tags: [] });

/** The current request specifies the layout and page component names that the client needs to load. Pre-load their corresponding chunks in the document. */
export const getSSRRoutes = () => ssrRoutes.tags;

// Already navigated on the client side. Subsequently loaded chunks might have been deleted during a redeployment.
let navigated = false;

/**
 * Load layout or page modules, waiting for the i18n submodule to load the current language pack.
 * Chunk loading failures during navigation are typically caused by redeploying which deletes old chunks, requiring a page reload.
 * On initial load, it's an issue with the deployment. During offline mode, it's a network issue. Reloads also fail, resulting in a rendering of an error page.
 */
async function loadModule({ load, tag }: RouteInfo) {
  if (isServer) ssrRoutes.tags = [...ssrRoutes.tags, tag];
  let mod: ElementModule;
  try {
    mod = await load();
  } catch (err) {
    if (navigated && navigator.onLine && isOutdated(err)) return reload();
    throw err;
  }
  await i18n?.ready;
  return mod.default;
}

/** Page and layout tag names are generated from file paths. After module loading, the default exported elements are defined. */
export function defineElement(tag: string, cls: CustomElementConstructor) {
  if (!customElements.get(tag)) customElements.define(tag, cls);
}

/** Load all matching routes and commit them together. */
interface Navigation {
  path: string;
  query: QueryString;
  routes: MatchedRoute[];
  /** History, cached data, and scroll position restoration used at navigation start */
  key: string;
  type: NavigationType;
  /** Refresh layout data after form submissions and `invalidate()`. */
  invalidate?: boolean;
  keepScroll?: boolean;
  /** Render an error page at the route location if an error occurs before loading, such as errors in `handle` or `action`. */
  error?: RouteError;
  /** Server-side data. Both layout and page share the same request */
  serverData?: Promise<RouteDataFile>;
  /** Resolve after rendering at all levels. Follow new navigation when replaced. Reject on load error if no error page is present. */
  done: PromiseWithResolvers<void>;
}

const navigation = isolate<{ current?: Navigation }>({});

/** The client retrieves data from the server via a data file. A single request is made per navigation session. */
async function loadServerData(nav: Navigation, tag: string, params: Params) {
  if (isServer) return runServerLoad(tag, params);
  nav.serverData ||= fetchServerData(nav.path, String(nav.query));
  const { data, error } = await nav.serverData;
  if (error?.tag === tag) throw new HttpError(error.status, error.message);
  return data[tag];
}

/** Execute `load` to fetch data, hydrating with server-rendered data. */
async function runLoad(nav: Navigation, cls: CustomElementConstructor, info: RouteInfo, params: Params) {
  const { path } = nav;
  const ssrResult = isServer ? undefined : takeSSRData(path, info.tag);
  if (ssrResult) return ssrResult.data;
  const { load } = getPageOptions(cls);
  const serverLoad = hasServerLoad(info);
  if (!load && !serverLoad) return;
  const serverData = serverLoad ? await loadServerData(nav, info.tag, params) : undefined;
  const data = load ? await load({ params, data: serverData }) : serverData;
  // The server module data has already been converted.
  return setSSRData(path, info.tag, data, !load);
}

/** Use leave data during forward and backward navigation. Do not execute `load`. */
async function loadData(nav: Navigation, cls: CustomElementConstructor, info: RouteInfo, params: Params) {
  const { error, key } = nav;
  if (error?.tag === info.tag) throw new HttpError(error.status, error.message);
  if (isServer) return runLoad(nav, cls, info, params);
  const cached = getHistoryEntry(key)?.data;
  if (cached && info.tag in cached) return cached[info.tag];
  const data = await runLoad(nav, cls, info, params);
  cacheHistoryData(key, info.tag, data);
  return data;
}

/** Load a route layer's module, data, title, and meta; `error` indicates a rendering error page. */
async function loadRoute(nav: Navigation, { info, params }: MatchedRoute, error?: ErrorData): Promise<RouteResult> {
  const cls = await loadModule(info);
  const reused = info.layout && !nav.invalidate && getReusableLayout(info.tag, params);
  const data = error || (reused ? reused.data : await loadData(nav, cls, info, params));
  return withHead({ info, cls, params, data });
}

let headRevision = 0;
let refreshing: Promise<void> | undefined;

async function withHead(route: Pick<RouteResult, 'info' | 'cls' | 'params' | 'data'>): Promise<RouteResult> {
  const { title, meta, jsonLd } = getPageOptions(route.cls);
  const ctx = { params: route.params, data: route.data };
  return {
    ...route,
    headRevision,
    title: typeof title === 'function' ? await title(ctx) : title,
    meta: (typeof meta === 'function' ? await meta(ctx) : meta) || {},
    // Escape closing script tags and reuse the same text during hydration.
    jsonLd: JSON.stringify(typeof jsonLd === 'function' ? await jsonLd(ctx) : jsonLd)?.replaceAll('<', '\\u003c'),
  };
}

// Routes load in parallel. Recheck all titles before committing because fallback translations may arrive late.
async function settleHeads(routes: RouteResult[]) {
  if (!i18n || isServer) return routes;
  await i18n.ready;
  while (routes.some((route) => route.headRevision !== headRevision)) {
    routes = await Promise.all(routes.map((route) => (route.headRevision === headRevision ? route : withHead(route))));
    await i18n.ready;
  }
  return routes;
}

// Reuse the current route data when translations change to avoid rerunning load.
async function refreshHead() {
  const { routes, path } = committed;
  if (path === undefined) return;
  const updated = await settleHeads(routes);
  if (routes !== committed.routes) return;
  const previousTitle = getCommittedTitle();
  committed.routes = updated;
  const title = getCommittedTitle();
  if (title !== previousTitle) titleStore({ title });
  updateHead(getRouteHead(path));
}

/**
 * For `ssr = false`, the server emits an empty outlet for the client to populate.
 * Server loaders still run for this route and its children. Embed their results to avoid fetching again during hydration.
 * Return the outermost error and its HTTP status so the client can render the corresponding error page.
 */
async function loadClientRoutes(path: string, routes: MatchedRoute[]) {
  ssrRoutes.tags = [...ssrRoutes.tags, ...routes.map(({ info }) => info.tag)];
  const errors = await Promise.all(
    routes.map(async ({ info, params }) => {
      if (!hasServerLoad(info)) return;
      try {
        setSSRData(path, info.tag, await runServerLoad(info.tag, params), true);
      } catch (err) {
        return toRouteError(info.tag, err);
      }
    }),
  );
  return errors.find(Boolean);
}

const NOT_FOUND: ErrorData = { status: 404, message: 'Not Found' };

/**
 * Load matched routes in parallel. Render the outermost error in place of its route and skip descendants.
 * Propagate redirects and errors without an error page. On the server, load only routes that support SSR.
 */
async function loadRoutes(nav: Navigation) {
  const { path, routes } = nav;
  const clientIndex = isServer ? routes.findIndex(({ info }) => info.ssr === false) : -1;
  const serverRoutes = clientIndex === -1 ? routes : routes.slice(0, clientIndex);
  const clientError = clientIndex !== -1 && loadClientRoutes(path, routes.slice(clientIndex));
  const loading = serverRoutes.map((route) =>
    route.info === errorPage ? loadRoute(nav, { ...route, params: {} }, NOT_FOUND) : loadRoute(nav, route),
  );
  // Stop waiting for nested routes after an error and ignore their failures.
  for (const promise of [...loading, clientError]) if (promise) promise.catch(() => {});
  const loaded: RouteResult[] = [];
  for (const [index, promise] of loading.entries()) {
    try {
      loaded.push(await promise);
    } catch (reason) {
      if (!errorPage) throw reason;
      const { info, params } = serverRoutes[index];
      const error = toRouteError(info.tag, reason);
      setSSRError(path, error);
      const { status, message } = error;
      return [...loaded, await loadRoute(nav, { info: errorPage, params }, { status, message })];
    }
  }
  const error = await clientError;
  if (error) setSSRError(path, error);
  return loaded;
}

/**
 * Commit the title, metadata, and `routeStore` together so mounted outlets and layouts update in the same render cycle.
 */
function commit({ path, query }: Navigation, routes: RouteResult[]) {
  const page = routes.at(-1);
  // Fall back to the site title for pages without a title.
  titleStore({ title: page?.title });
  routeStore({ path, query, params: page && !page.info.layout ? page.params : {} });
  committed.path = path;
  committed.routes = routes;
  for (const outlet of outlets) outlet.update();
  if (!isServer) {
    flushLanguageUpdate();
    updateHead(getRouteHead(path));
    // Preserve the server-provided locales during hydration. Only server paths determine which locales support dynamic parameters.
    if (siteUrl && navigated) {
      const languages =
        i18n?.usesLocalePrefix(path) && page && !Object.keys(page.params).length ? Object.keys(i18n.resources) : [];
      updateSeoLinks(
        !page || page.info === errorPage
          ? []
          : getSeoLinks(
              siteUrl,
              getUrlBarPath(path),
              languages,
              i18n?.fallbackLanguage || '',
              (lang) => history.basePath + localizedPath(lang, path),
            ),
      );
    }
  }
  // Update `routeStore` before defining elements because registration upgrades existing elements immediately.
  for (const { info, cls } of routes) defineElement(info.tag, cls);
  setSSRReady();
}

/** For mounted outlets, `owner` is the enclosing layout tag or an empty string at the root. */
type Outlet = {
  transition: boolean;
  owner: string;
  getScrollContainer: () => Element | null | undefined;
  update: () => void;
};

const outlets = new Set<Outlet>();

/** Register the outlet for view transitions and scroll restoration. Return a function that unregisters it. */
export function addOutlet(outlet: Outlet) {
  outlets.add(outlet);
  return () => outlets.delete(outlet);
}

/** Use view transitions when requested by a matched outlet, except during initial hydration. */
const useTransition = (routes: RouteResult[]) =>
  committed.path !== undefined &&
  'startViewTransition' in document &&
  [...outlets].some(({ transition, owner }) => transition && getLevel(owner, routes) !== -1);

/**
 * Commit and wait for all levels to render. Preserve existing content if a newer navigation has started.
 * When using view transitions, the entire commit occurs in a single transition: the old view is the complete original page, and the new view is rendered at all layers.
 */
async function render(nav: Navigation, routes: RouteResult[], queryOnly: boolean) {
  const apply = async () => {
    if (navigation.current !== nav) return;
    commit(nav, routes);
    // Outlets and layouts render in microtasks scheduled during the commit. New elements render synchronously.
    await Promise.resolve();
  };
  if (!isServer && !queryOnly && useTransition(routes)) await document.startViewTransition(apply).updateCallbackDone;
  else await apply();
}

// Store the page scroll position when leaving a history record, where the key is the history record's key.
const scrollPositions = new Map<string, number>();
// Navigation type of the current history record.
let navigationType: NavigationType = 'traverse';
// Already handled scroll history. Maintains scroll position when re-rendering the same history entry.
let scrolledKey: string | undefined;

/** The scroll container of the outlet used for rendering the page */
function getPageScrollContainer() {
  const { routes } = committed;
  for (const { owner, getScrollContainer } of outlets) {
    if (getLevel(owner, routes) === routes.length - 1) return getScrollContainer();
  }
}

function rememberScrollPosition(event: Event) {
  // Older Gem versions do not report the navigation type. Preserve their push/traverse behavior.
  navigationType =
    (event as CustomEvent<NavigationType | null>).detail ||
    (globalThis.history.state?.$key === history.currentKey ? 'push' : 'traverse');
  const container = getPageScrollContainer();
  if (container) scrollPositions.set(history.currentKey, container.scrollTop);
}

/** Restore scroll position after page render, scroll to top when navigating to new history entry */
async function restoreScrollPosition({ key, type }: Navigation) {
  const container = getPageScrollContainer();
  if (!container || key === scrolledKey) return;
  scrolledKey = key;
  const scrollTop = scrollPositions.get(key);
  if (type === 'traverse' && scrollTop !== undefined) {
    // Wait for server-only elements to expand the page
    await waitServerElements();
    if (key === history.currentKey) container.scroll({ top: scrollTop, left: 0, behavior: 'instant' });
    return;
  }
  // Go forward, backward, or when page loads with unknown position (e.g., after refresh), restore browser's scroll position. Browser restores only the document's scroll position.
  if (type === 'traverse' && container === document.scrollingElement) return;
  if (!history.getParams().hash) container.scroll({ top: 0, left: 0, behavior: 'instant' });
}

/** Load, commit, and render unless a newer navigation takes over. */
async function run(nav: Navigation) {
  const isCurrent = () => navigation.current === nav;
  try {
    const routes = await settleHeads(await loadRoutes(nav));
    if (!isCurrent()) return;
    // Query updates do not need a page transition, which could obscure open menus.
    const queryOnly = nav.path === committed.path && String(nav.query) !== String(routeStore.query);
    // Replacing a query (e.g., filtering) preserves scroll, while pushing a new entry resets it.
    const keepScroll = nav.keepScroll || (nav.type === 'replace' && queryOnly);
    await render(nav, routes, queryOnly);
    if (!isCurrent()) return;
    if (!isServer) {
      if (keepScroll) scrolledKey = nav.key;
      else restoreScrollPosition(nav);
      navigationStore({ pending: false });
    }
    nav.done.resolve();
  } catch (err) {
    if (!isCurrent()) return;
    // Replace current navigation
    if (!isServer && err instanceof Redirect) return navigate(err.location, { replace: true });
    if (!isServer) {
      flushLanguageUpdate();
      navigationStore({ pending: false });
    }
    nav.done.reject(err);
  }
}

/** Begin navigation to the current URL, overriding ongoing navigation */
function startNavigation(options: Pick<Navigation, 'invalidate' | 'error' | 'keepScroll'> = {}) {
  const { path, query } = history.getParams();
  // When the faulty route is known, do not load deeper nested routes.
  const matched = matchRoutes(path);
  const errorIndex = matched.findIndex(({ info }) => info.tag === options.error?.tag);
  const routes = errorIndex === -1 ? matched : matched.slice(0, errorIndex + 1);
  const nav: Navigation = {
    path,
    query,
    routes,
    key: history.currentKey,
    type: navigationType,
    ...options,
    done: Promise.withResolvers(),
  };
  // Ignore errors when nothing is awaiting the navigation, such as clicking a link when no error page exists.
  nav.done.promise.catch(() => {});
  const prev = navigation.current;
  navigation.current = nav;
  if (!isServer) {
    navigationStore({ pending: true });
    if (prev) {
      navigated = true;
      clearActionStore();
      prev.done.resolve(nav.done.promise);
      // Without a cache, fetch server data, server-only elements, and route modules in parallel.
      if (!getHistoryEntry(nav.key)) {
        if (needServerData(routes, nav.invalidate)) {
          nav.serverData = fetchServerData(path, String(query));
          nav.serverData.catch(() => {});
        }
        loadPageElements();
      }
    }
  }
  run(nav);
  return nav.done.promise;
}

/**
 * During server-side rendering, load the route for the current request, starting from the first outlet, and complete after rendering all levels of outlets.
 * Do not load when rendering the shell page.
 */
export function loadServerRoutes() {
  if (requestState.shell) return Promise.resolve();
  return navigation.current?.done.promise || startNavigation({ error: requestState.error });
}

/** Client starts routing: hydrates server-rendered pages, navigates on route or query parameter changes, and tracks/restores scroll position. */
export function startRouter() {
  history.addEventListener('beforechange', rememberScrollPosition);
  connect(history.store, async () => {
    const { path, query } = history.getParams();
    if (i18n?.usesLocalePrefix(path)) {
      const { lang } = split(location.pathname.slice(history.basePath.length));
      if (lang !== i18n.currentLanguage) {
        const key = history.currentKey;
        await i18n.setLanguage(lang, true);
        if (key === history.currentKey) startNavigation({ invalidate: true });
        return;
      }
    }
    const { current } = navigation;
    // Only changes in hash or history state.
    if (current && path === current.path && String(query) === String(current.query)) return;
    startNavigation();
  });
  startNavigation({ error: takeSSRError(history.getParams().path) });
}

/**
 * Navigate to `href`. Reload the document for cross-origin URLs or absolute URLs that switch languages. Reload the route for the current URL.
 * Resolve after rendering. Use `invalidate` to bypass the cache and `error` to identify the route that renders the error page.
 */
export function navigate(
  href: string,
  { replace, ...options }: { replace?: boolean } & Pick<Navigation, 'invalidate' | 'error'> = {},
) {
  if (options.invalidate) clearClientCache();
  const { origin, pathname, search, hash } = new URL(href, location.href);
  const { basePath } = history;
  if (origin !== location.origin || (basePath && pathname !== basePath && !pathname.startsWith(`${basePath}/`))) {
    location.assign(href);
    return new Promise<void>(() => {});
  }
  const path = getInternalPath(pathname);
  if (i18n?.usesLocalePrefix(path) && pathname !== getUrlBarPath(path)) {
    location.assign(href);
    return new Promise<void>(() => {});
  }
  const current = history.getParams();
  // Convert to `URLSearchParams` before comparing because `QueryString` includes the leading `?`.
  if (path !== current.path || String(new URLSearchParams(search)) !== String(new URLSearchParams(current.query))) {
    history[replace ? 'replace' : 'push']({ path, query: search, hash });
  }
  // The history listener is executed in a subsequent microtask. The address is now consistent with the current navigation and no further navigation will be initiated.
  return startNavigation(options);
}

/**
 * Reload the current page and layout data without refreshing the page. Page elements will be reused, for example, after calling an API to modify data.
 * The preloaded result and historical cache are no longer used. Resolution occurs after page rendering, while an error is rejected if no error page is loaded.
 *
 * @example
 * ```ts
 * await apis.api.likes(slug).POST({ count: 1 });
 * await invalidate();
 * ```
 */
export function invalidate() {
  return navigate(location.href, { replace: true, invalidate: true });
}

/**
 * Submits the form to `actions` without page refresh. The submission URL is the form's or `submitter`'s `action`, e.g., `?/login`
 *
 * Navigates on the client on redirect, renders error page on error, does not reload data on `fail`, otherwise reloads current page data.
 * Returns the result of the action after page rendering, updating `actionStore` simultaneously on success and `fail`.
 * Form has `aria-busy` attribute during request, e.g. `form[aria-busy] button { opacity: 0.5 }`
 *
 * @example
 * ```ts
 * html`<form method="post" action="?/login" @submit=${this.#submit}></form>`;
 *
 * #submit = async (evt: SubmitEvent) => {
 *   evt.preventDefault();
 *   const result = await submitAction(evt.target as HTMLFormElement, evt.submitter);
 *   if (result.type === 'failure') this.#state({ errors: result.data });
 * };
 * ```
 */
export async function submitAction(form: HTMLFormElement, submitter?: HTMLElement | null): Promise<ActionResult> {
  const action = submitter?.getAttribute('formaction') ? (submitter as HTMLButtonElement).formAction : form.action;
  form.ariaBusy = 'true';
  const res = await fetch(action, {
    method: 'POST',
    headers: { accept: 'application/json' },
    body: new FormData(form, submitter),
  }).finally(() => (form.ariaBusy = null));
  if (!res.ok) throw new HttpError(res.status, `gemkit: failed to submit \`${action}\``);
  const result: ActionResult = await res.json();
  const name = getActionName(new URL(action).searchParams);
  // Action failed, data not updated, no reload performed.
  if (result.type === 'failure') {
    actionStore({ name, result });
    return result;
  }
  // After submission, cookies and other states might change, making previous data unusable.
  if (result.type === 'redirect') {
    await navigate(result.location, { invalidate: true });
    return result;
  }
  const error = result.type === 'error' ? result.error : undefined;
  await navigate(location.href, { replace: true, invalidate: true, error });
  if (result.type === 'success') actionStore({ name, result });
  return result;
}

type ActionReturn<F> = F extends (...args: any) => infer R ? Awaited<R> : never;

/** The type of the result sent to the client is `undefined` when no value is returned. */
// biome-ignore lint/suspicious/noConfusingVoidType: An action without a return value returns `void` and cannot be assigned to `undefined`
type ClientData<T> = [T] extends [undefined | void] ? undefined : Jsonify<T>;

/** The type of the action result on the client side, including both successful results and the `fail` `data` converted to JSON. */
export type ActionResultOf<F> = ActionResult<
  ClientData<Exclude<ActionReturn<F>, ActionFailure<any>>>,
  ClientData<ActionReturn<F> extends infer D ? (D extends ActionFailure<infer T> ? T : never) : never>
>;

/** Actions of `formActions` */
export type FormAction<F> = {
  /** The parameter is a callback after submission, and the return value serves as the remaining form properties. */
  (
    callback?: (result: ActionResultOf<F>, form: HTMLFormElement) => void,
  ): {
    method: 'post';
    action: string;
    onsubmit: (evt: SubmitEvent) => void;
  };
  /** This action's last successful or `fail` result comes from `actionStore`, and the element requires `@connectStore(actionStore)`. */
  readonly result: Extract<ActionResultOf<F>, { type: 'success' | 'failure' }> | undefined;
};

export type FormActions<A> = { [K in keyof A & string]: FormAction<A[K]> };

/**
 * Use the `actions` type from `*.server.ts` to infer the remaining form properties, and invoke `submitAction` upon submission.
 * The callback receives the action result and the form. The submission URL retains the current page's query parameters, e.g. `?/login&next=1`.
 *
 * @example
 * ```ts
 * const { login } = formActions<FormActions>();
 *
 * html`<form ${login((result) => result.type === 'failure' && this.#state({ errors: result.data.errors }))}></form>`;
 * ```
 */
export function formActions<A>() {
  return new Proxy({} as FormActions<A>, {
    get: (_, name: string) => {
      const formAction = (callback?: (result: ActionResult, form: HTMLFormElement) => void) => ({
        method: 'post',
        // The page rendered after native submission and the page returned to after navigation use these query parameters.
        action: `?/${name}${String(routeStore.query).replace('?', '&')}`,
        onsubmit: async (evt: SubmitEvent) => {
          evt.preventDefault();
          const form = evt.target as HTMLFormElement;
          // Cannot be written as `callback?.(await submitAction(...))` because the callback parameters are not executed when no callback is present.
          const result = await submitAction(form, evt.submitter);
          callback?.(result, form);
        },
      });
      return Object.defineProperty(formAction, 'result', {
        get: () => (actionStore.name === name ? actionStore.result : undefined),
      });
    },
  });
}
