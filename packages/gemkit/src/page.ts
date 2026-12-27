import type { Meta } from './meta';

export type Params = Record<string, string>;

/**
 * The `title`, `meta`, and `load` parameters; `params` are route parameters.
 * `title` and `meta` data come from the `load` function, which in turn returns the result of the `load` function in the corresponding `*.server.ts` file, typed as `ServerData` from `$types`.
 */
export interface RouteContext<P extends Params = Params, D = unknown> {
  /** Route parameters, layout excluding the sub-route portion */
  params: P;
  data: D;
}

export interface LayoutOptions<P extends Params = Params, D = unknown, S = any> {
  /**
   * Load data before rendering, with the result passed to the element via the `data` attribute.
   *
   * Executed during both server-side rendering and client-side navigation, so only homomorphic APIs can be used, such as `import()` and `fetch`.
   * The result of server-side rendering is output to the page and directly used during hydration, so the return value must be a JSON value.
   * Code that can only run on the server should be placed in a corresponding `*.server.ts` file, whose `load` result is the `data` parameter.
   * Use the result of `*.server.ts` directly when the option is not provided.
   */
  load?: (ctx: RouteContext<P, S>) => D | Promise<D>;
  /**
   * The page's `<meta>` tags, such as `{ description: '...', 'og:image': '...' }`, can be generated based on route parameters and data.
   * Layout and page merged together, inner overrides outer for same-key entries
   */
  meta?: Meta | ((ctx: RouteContext<P, D>) => Meta | Promise<Meta>);
}

export interface PageOptions<P extends Params = Params, D = unknown, S = any> extends LayoutOptions<P, D, S> {
  /** Page title, generated based on route parameters and page data. */
  title?: string | ((ctx: RouteContext<P, D>) => string | Promise<string>);
  /** List of parameters used during dynamic route prerendering; each language is invoked separately, with an empty string for `lang` when no multilingual context exists. */
  paths?: (ctx: { lang: string }) => P[] | Promise<P[]>;
}

type RouteClass = new (...args: any) => HTMLElement;

/** The `params` and `data` properties of page and layout elements must align with the type parameters, e.g., matching the return value of `load`. */
type RouteElementClass<P, D> = new (...args: any) => HTMLElement & { params?: P; data?: D };

const optionsMap = new WeakMap<RouteClass, PageOptions<any, any, any>>();

/**
 * Mark page elements so that the page file defaults to export the element. The tag name is generated from the file path.
 *
 * Page elements can access route parameters via the `params` and `data` properties, and the results from `load`.
 * The type parameters are sequentially the route parameters, `data`, and server-side data (the `data` within the `load` parameter), for example `@page<Params, Post, ServerData>`
 *
 * @example
 * ```ts
 * @page('Home')
 * export default class HomePage extends GemElement {}
 * ```
 */
export function page<P extends Params = Params, D = unknown, S = any>(options: string | PageOptions<P, D, S> = {}) {
  return (cls: RouteElementClass<P, D>, _: ClassDecoratorContext) => {
    optionsMap.set(cls, typeof options === 'string' ? { title: options } : options);
  };
}

/**
 * Mark layout elements. The `_layout` file must default-export the element, with the tag name derived from the file path.
 *
 * Layout elements can access route parameters (excluding child route portions) via the `params` and `data` properties, as well as the result from `load`.
 * When navigating between child routes, the route parameters remain unchanged and no reload occurs.
 *
 * @example
 * ```ts
 * @layout({ load: () => fetch('/api/menu').then((res) => res.json()) })
 * export default class RootLayout extends GemElement {}
 * ```
 */
export function layout<P extends Params = Params, D = unknown, S = any>(options: LayoutOptions<P, D, S> = {}) {
  return (cls: RouteElementClass<P, D>, _: ClassDecoratorContext) => {
    optionsMap.set(cls, options);
  };
}

export function getPageOptions(cls: RouteClass): PageOptions<Params, any> {
  return optionsMap.get(cls) || {};
}
