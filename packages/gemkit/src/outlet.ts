import { adoptedStyle, boolattribute, css, GemElement, html, keyed, mounted, property, template } from '@mantou/gem';
import type { RouteItem } from '@mantou/gem/elements/base/route';
import { isServer } from '@mantou/gem/lib/server';
import { ssrContext } from '@mantou/gem-ssr/decorators';

import { addOutlet, defineElement, getCommittedRoutes, getLevel, loadServerRoutes } from './navigation';
import { getRender, isOwner, type RouteInfo, setRoutes } from './route';

// The `<gemkit-outlet>` in server-side rendering is upgraded at definition time, so routing should be set before definition.
export function setOutlets(routes: Record<string, RouteItem<RouteInfo>[]>, error?: RouteItem<RouteInfo>) {
  setRoutes(routes, error);
  defineElement('gemkit-outlet', GemkitOutletElement);
}

/** Ancestor element, including the host of ShadowDOM */
function* ancestors(node: Node) {
  let current = node.parentNode;
  while (current) {
    if (current instanceof Element) yield current;
    current = current instanceof ShadowRoot ? current.host : current.parentNode;
  }
}

const style = css`
  :scope {
    display: contents;
  }
`;

/**
 * Render child routes in layout
 *
 * Render the route at the current nesting level in the submitted navigation. Recreate page elements when page parameters change (e.g. from `/blog/a` to `/blog/b`).
 * Elements and state are not reused. Reuse only occurs when query parameters change, the form is submitted, or `invalidate()` is called to reload the page.
 */
@adoptedStyle(style)
class GemkitOutletElement extends GemElement {
  /** The scroll container for restoring or resetting scroll position, defaulting to the outermost outlet, with the outermost defaulting to the document. */
  @property scrollContainer?: Element | (() => Element | null | undefined);
  /** Apply a single view transition to the entire navigation when this outlet rerenders. */
  @boolattribute transition: boolean;

  // During SSR, wait for the route to load and commit before rendering the outlet.
  #wait = isServer && ssrContext.waits.set(this, loadServerRoutes().then(this.update));

  #ownerTag?: string;

  // The tag name of the layout, root route is an empty string.
  get #owner() {
    this.#ownerTag ??= [...ancestors(this)].find((element) => isOwner(element.localName))?.localName ?? '';
    return this.#ownerTag;
  }

  get #scrollContainer(): Element | null | undefined {
    const { scrollContainer } = this;
    if (scrollContainer) return typeof scrollContainer === 'function' ? scrollContainer() : scrollContainer;
    for (const node of ancestors(this)) {
      if (node instanceof GemkitOutletElement) return node.#scrollContainer;
    }
    return document.scrollingElement;
  }

  @mounted()
  #register = () => {
    const outlet = this;
    return addOutlet({
      owner: this.#owner,
      get transition() {
        return outlet.transition;
      },
      getScrollContainer: () => this.#scrollContainer,
      update: this.update,
    });
  };

  // Preserve content before hydration and while the enclosing layout is being removed.
  // Server-side rendered routes output an empty outlet. When no matching child routes are found (and no error page is displayed), the output is empty.
  @template()
  #content = () => {
    const routes = getCommittedRoutes();
    const level = getLevel(this.#owner, routes);
    if (!routes.length || level === -1) return;
    const route = routes[level];
    if (!route) return isServer ? undefined : html``;
    const { info, params, data } = route;
    const key = info.layout ? info.tag : info.tag + JSON.stringify(params);
    return html`${keyed(key, getRender(info)(params, data))}`;
  };
}
