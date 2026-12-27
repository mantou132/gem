import type { Emitter } from '../../lib/decorators';
import { adoptedStyle, boolattribute, effect, emitter, light, property, shadow, template } from '../../lib/decorators';
import { createState, css, GemElement, html } from '../../lib/element';
import type { UpdateHistoryParams } from '../../lib/history';
import { history, titleStore } from '../../lib/history';
import type { TemplateResult } from '../../lib/lit-html';
import type { Store } from '../../lib/store';
import { connect, createStore } from '../../lib/store';
import type { QueryString } from '../../lib/utils';
import { addListener, createPath, matchPath } from '../../lib/utils';

export { createHistoryParams, type RouteOptions } from '../../lib/history';
export { createPath, matchPath } from '../../lib/utils';

type Params = Record<string, string>;

export interface RouteItem<T = unknown> {
  // Supports *
  // Supports /a/*
  // Relative paths are not supported
  // Cannot match query string
  pattern: string;
  redirect?: string;
  content?: TemplateResult;
  // Returning `undefined` means `render` will not be executed, enabling React-like component mounting under `<gem-route>` elements.
  getContent?: (
    params: Params,
    renderRoot: DocumentFragment | GemLightRouteElement,
  ) => TemplateResult | undefined | Promise<TemplateResult | undefined>;
  title?: string;
  // Used to pass data
  data?: T;
}

export type RoutesObject<T = unknown> = Record<string, RouteItem<T>>;

const INIT_CONTENT = html``;

type State = {
  content?: TemplateResult;
};

export type RouteTrigger = {
  store?: Store<any>;
  replace: (arg: UpdateHistoryParams) => void;
  getParams: () => { path: string; query?: string | QueryString; hash?: string };
};

const scrollPositionMap = new Map<string, number>();

// Navigated to a new history entry, returns `false` for forward, backward, and page reload.
let pushed = false;

@light({ penetrable: true })
export class GemLightRouteElement extends GemElement {
  @boolattribute transition: boolean;
  @property routes?: RouteItem[] | RoutesObject;
  /**
   * The store updated after route refresh contains safe route data that can be read from it.
   *
   * @example
   * const locationStore = GemRouteElement.createLocationStore()
   * html`<gem-route .locationStore=${locationStore}>`
   */
  @property locationStore?: ReturnType<(typeof GemRouteElement)['createLocationStore']>;
  @property key?: any; // Besides the href providing an alternative way to update, such as language updates, also require a <gem-route> refresh.
  @emitter loading: Emitter<RouteItem | null>;
  @emitter beforeroutechange: Emitter<RouteItem | null>;
  @emitter routechange: Emitter<RouteItem | null>; // Path or key changes, including initial render
  @emitter error: Emitter<any>;

  /**
   * Automatically restore the scroll position of the scroll container, scrolling to the top when navigating to a new history entry.
   * The function does not handle route navigation when returning null, for example, scrolling is only needed after child routes have rendered.
   */
  @property scrollContainer?: Element | (() => Element | null | undefined);
  /**Wait before restoring scroll position, e.g., waiting for asynchronously loaded content to expand the scroll container */
  @property scrollWait?: () => Promise<unknown>;
  /**Default to not scroll when `hash` is present. */
  @property scrollIgnoreHash?: boolean;

  @property trigger: RouteTrigger = history;

  /**The currently used router object */
  currentRoute: RouteItem | null;
  /**The params of the currently matched route */
  currentParams: Params = {};

  /**Do not share multiple `<gem-route>` instances, as that would trigger updates before subsequent elements are unmounted. */
  static createLocationStore = () => {
    const { path, query, hash, data } = history.getParams();
    return createStore({ path, query, hash, data, params: {} as Params });
  };

  static findRoute = (target: RouteItem[] | RoutesObject = [], path: string) => {
    let defaultRoute: RouteItem | null = null;
    let routes: RouteItem[];
    if (Array.isArray(target)) {
      routes = target;
    } else {
      routes = Object.values(target);
    }
    for (const route of routes) {
      if ('*' === route.pattern) {
        defaultRoute = route;
      } else {
        const params = matchPath(route.pattern, path);
        if (params) {
          return { route, params };
        }
      }
    }
    return { route: defaultRoute };
  };

  get #scrollContainer() {
    return typeof this.scrollContainer === 'function' ? this.scrollContainer() : this.scrollContainer;
  }

  #state = createState<State>({ content: INIT_CONTENT });

  #updateLocationStore = () => {
    if (!this.locationStore) return;
    const { path, query, hash, data } = history.getParams();
    this.locationStore({
      path,
      params: this.currentParams,
      query,
      hash,
      data,
    });
  };

  // Already handled scroll history. Maintains scroll position when re-rendering the same history entry.
  #scrolledKey?: string;

  #updateScrollContainerPosition = async () => {
    const container = this.#scrollContainer;
    const key = history.currentKey;
    if (!container || key === this.#scrolledKey) return;
    this.#scrolledKey = key;
    const scrollTop = scrollPositionMap.get(key);
    if (!pushed && scrollTop !== undefined) {
      await this.scrollWait?.();
      // Navigation might have occurred during waiting.
      if (key === history.currentKey) container.scroll(0, scrollTop);
      return;
    }
    // Go forward, backward, or when page loads with unknown position (e.g., after refresh), restore browser's scroll position. Browser restores only the document's scroll position.
    if (!pushed && container === document.scrollingElement) return;
    if (this.scrollIgnoreHash || !history.getParams().hash) container.scroll(0, 0);
  };

  #lastLoader?: TemplateResult | Promise<TemplateResult | undefined>;
  #setContent = (route: RouteItem | null, params: Params, content?: TemplateResult) => {
    this.beforeroutechange(route);
    this.#lastLoader = undefined;
    this.currentRoute = route;
    this.currentParams = params;
    const changeContent = async () => {
      this.#state({ content });
      // Ensure the new page can access the updated route data.
      this.#updateLocationStore();
      // Wait for the page to be fully rendered
      await Promise.resolve();
      this.#updateScrollContainerPosition();
      this.routechange(this.currentRoute);
    };
    if (this.transition && 'startViewTransition' in document) {
      (document as any).startViewTransition(() => changeContent());
    } else {
      changeContent();
    }
  };

  @effect((i) => [i.scrollContainer])
  #rememberScrollPosition = () => {
    if (!this.scrollContainer) return;
    return addListener(history, 'beforechange', () => {
      // Browser history is updated on forward and backward navigation, but Gem's history has not changed.
      pushed = globalThis.history.state?.$key === history.currentKey;
      const container = this.#scrollContainer;
      if (container) scrollPositionMap.set(history.currentKey, container.scrollTop);
    });
  };

  // history or i18n
  @effect((i) => [i.scrollContainer])
  #connectTriggerStore = () => this.trigger.store && connect(this.trigger.store, () => this.#state());

  #updateContentDep = () => {
    const { path, query, hash } = this.trigger.getParams();
    return [this.key, path, query, hash] as const;
  };

  @effect((i) => i.#updateContentDep())
  #updateContent = ([key, path]: any, old?: any) => {
    // Only the query parameters have changed.
    if (old && key === old[0] && path === old[1]) {
      this.#updateLocationStore();
      return;
    }
    this.update();
  };

  @template((i) => !i.inert)
  #content = () => {
    const { content } = this.#state;
    if (content === undefined) return;

    if (!this.shadowRoot) {
      if (content === INIT_CONTENT) return;
      return html`${content}`;
    }

    return content === INIT_CONTENT ? html`<slot></slot>` : content;
  };

  // Rewrite `update` and expose it as a public field
  update = async () => {
    const { path, hash, query } = this.trigger.getParams();
    const { route, params = {} } = GemRouteElement.findRoute(this.routes, path);
    const { redirect, content, getContent } = route || {};
    if (redirect) {
      this.trigger.replace({
        path: createPath(redirect, params),
        query,
        hash,
      });
      return;
    }
    if (this.trigger === history) {
      // Nested route execution order is also from parent to child.
      if (location.href !== titleStore.url || route?.title) {
        titleStore({ url: location.href, title: route?.title });
      }
    }
    const contentOrLoader = content || getContent?.(params, this.shadowRoot || this);
    this.loading(route);
    this.#lastLoader = contentOrLoader;
    const isSomeLoader = () => this.#lastLoader === contentOrLoader;
    try {
      const newContent = await contentOrLoader;
      if (isSomeLoader()) this.#setContent(route, params, newContent);
    } catch (err) {
      if (isSomeLoader()) this.error(err);
    }
  };
}

const style = css`
  :host(:where(:not([hidden]))),
  :not(:defined) {
    display: contents;
  }
`;

@shadow()
@adoptedStyle(style)
export class GemRouteElement extends GemLightRouteElement {}
