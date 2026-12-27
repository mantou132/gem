import { matchPath, type TemplateResult } from '@mantou/gem';
import type { RouteItem } from '@mantou/gem/elements/base/route';

import type { ErrorData } from './error';
import type { Params } from './page';

type ElementModule = { default: CustomElementConstructor };

/** Information about generated routes, used for link prefetching */
export interface RouteInfo {
  tag: string;
  load: () => Promise<ElementModule>;
  /** There is `*.server.ts` */
  server?: boolean;
  /** `*.server.ts` does not export `load` (build-time analysis); no server-side data required. */
  noLoad?: boolean;
  /** `*.server.ts` exports `ssr = false`, or in a layout with `ssr = false`, server-side rendering is disabled. */
  ssr?: false;
  layout?: boolean;
  /** The parameter name for `[...rest]` */
  rest?: string;
}

/** Need to load server-side data */
export const hasServerLoad = ({ server, noLoad }: RouteInfo) => server && !noLoad;

/** Render a route layer, where `params` are the element's parameters, and `data` is the loaded data or an error page's `ErrorData`. */
type Render = (params: Params, data: unknown) => TemplateResult;

// Each layout's child routes have keys corresponding to the layout's tag name. The root route has an empty string as its key.
let outletRoutes: Record<string, RouteItem<RouteInfo>[]> = {};

// Error page, also the 404 page for unmatched routes, renders at the error route location when `handle`, `load`, etc. fail.
export let errorPage: RouteInfo | undefined;

// The rendering function of a router
const renders = new Map<RouteInfo, Render>();

export const getRender = (info: RouteInfo) => renders.get(info)!;

export function setRoutes(routes: Record<string, RouteItem<RouteInfo>[]>, error?: RouteItem<RouteInfo>) {
  outletRoutes = routes;
  errorPage = error?.data;
}

/** The tag name of the layout owning the child routes. The root route has an empty string. */
export const isOwner = (tag: string) => tag in outletRoutes;

/** Create page routes, using the page's tag name to render via `render`. */
export function pageRoute(pattern: string, info: RouteInfo, render: Render): RouteItem<RouteInfo> {
  renders.set(info, render);
  return { pattern, data: info };
}

/** Create a route for error pages, rendering 404 when no matching route is found. Use the page's tag name in the `render` function. */
export function errorRoute(info: RouteInfo, render: (params: Params, error: ErrorData) => TemplateResult) {
  renders.set(info, render as Render);
  return { pattern: '*', data: info } satisfies RouteItem<RouteInfo>;
}

/**
 * Create a layout route; `render` uses the layout's tag name for rendering, returning a function that creates routes for each matched path.
 * The layout of a route group matches multiple paths, sharing the same layout. Layout elements are reused when navigating between pages within it.
 */
export function layoutRoute(
  info: RouteInfo,
  render: (props: { params: Params; data: unknown }) => TemplateResult,
): (pattern: string) => RouteItem<RouteInfo> {
  const data = { ...info, layout: true };
  renders.set(data, (params, value) => render({ params, data: value }));
  return (pattern) => ({ pattern, data });
}

/** The parameter matched by `*` is named `0`. Change it to the parameter name `[...rest]` */
export function nameRestParam(params: Params, rest?: string) {
  if (!rest) return params;
  const { 0: value, ...others } = params;
  return { ...others, [rest]: value };
}

/** The route matching portion (`*`) does not belong to the layout parameters. */
const getLayoutParams = (params: Params) =>
  Object.fromEntries(Object.entries(params).filter(([key]) => !/^\d+$/.test(key)));

/** A matched route and its element parameters. Layout `params` exclude segments matched by child routes. */
export type MatchedRoute = { info: RouteInfo; params: Params };

/** Layout and page (or 404 page) matching via route path, matched layer by layer from the root route */
export function matchRoutes(path: string) {
  const result: MatchedRoute[] = [];
  let routes: RouteItem<RouteInfo>[] | undefined = outletRoutes[''];
  while (routes) {
    let params: Params | null = null;
    const info: RouteInfo | undefined = routes.find(({ pattern }) => (params = matchPath(pattern, path)))?.data;
    if (!info || !params) break;
    const named = nameRestParam(params, info.rest);
    result.push({ info, params: info.layout ? getLayoutParams(named) : named });
    routes = info.layout ? outletRoutes[info.tag] : undefined;
  }
  return result;
}

/** Page for path matching, returns `undefined` when no match is found (renders 404 page) */
export function matchPage(path: string) {
  const page = matchRoutes(path).at(-1);
  if (page && !page.info.layout && page.info !== errorPage) return page;
}

/** All page routes, excluding error pages */
export function getPageRoutes() {
  return Object.values(outletRoutes)
    .flat()
    .filter(({ data }) => data && !data.layout && data !== errorPage)
    .map(({ pattern, data }) => ({ info: data!, pattern }));
}
