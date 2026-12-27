import { SSR_HIDDEN, SSR_SERVER } from '../constants';
import { getServerElementKey } from '../decorators';

type ServerElementLoader = (
  key: string,
  tag: string,
  attrs: Record<string, string>,
  props: Record<string, unknown>,
) => Promise<string>;

let loader: ServerElementLoader | undefined;

/**
 * Sets a method to retrieve the HTML of server-only elements, invoked when the client creates server-only elements, for example, during client navigation.
 *
 * Return server-rendered HTML, where the content of the first occurrence of the tag element will be used as the client-side element's content.
 * The server can use `renderServerElement` to render.
 */
export function setServerElementLoader(fn: ServerElementLoader) {
  loader = fn;
}

/** The element's key, tag name, attribute, and property are used to retrieve the HTML rendered on the server. */
export function getServerElementParams(ele: Element) {
  const tag = ele.localName;
  const attrs = Object.fromEntries(ele.getAttributeNames().map((name) => [name, ele.getAttribute(name)!]));
  // The template-bound property is the element's own attribute.
  const props = Object.fromEntries(Object.entries(ele));
  return { key: getServerElementKey(tag, attrs, props), tag, attrs, props };
}

// Fetching HTML
const pendingLoads = new Set<Promise<unknown>>();

/**
 * Wait for the server-only and delayed view elements created by the client to fetch HTML. Consider failures as completion, for example, when the client navigates and then restores scroll position.
 *
 * Reused elements are updated in microtasks, and observation callbacks are also executed in microtasks, so we must wait until after the next frame render, ensuring all required elements have begun fetching.
 * No waiting required to complete drawing before this frame
 */
export async function waitServerElements() {
  await new Promise(requestAnimationFrame);
  return Promise.allSettled(pendingLoads);
}

/** Get the server-rendered element. Return `null` if not found. */
export async function loadServerElement({ key, tag, attrs, props }: ReturnType<typeof getServerElementParams>) {
  if (!loader) throw new Error('gem-ssr: server element loader is not set');
  const promise = loader(key, tag, attrs, props);
  const remove = () => pendingLoads.delete(promise);
  pendingLoads.add(promise);
  promise.then(remove, remove);
  const html = await promise;
  // `Document.parseHTMLUnsafe` removes comments, which hydration requires to be preserved.
  const template = document.createElement('template');
  template.setHTMLUnsafe(html);
  return template.content.querySelector(tag);
}

/** Content of elements using server-side rendering */
export function fillServerContent(ele: Element, source: Element) {
  const { shadowRoot } = source;
  if (shadowRoot) {
    const { mode, delegatesFocus, serializable, clonable, slotAssignment } = shadowRoot;
    const root = ele.shadowRoot || ele.attachShadow({ mode, delegatesFocus, serializable, clonable, slotAssignment });
    root.replaceChildren(...shadowRoot.childNodes);
  } else {
    ele.replaceChildren(...source.childNodes);
  }
}

/**
 * During client build, server-only elements marked with `@server()` are replaced with this class.
 *
 * Use server-rendered content for the initial screen, and fetch content client-side at creation or attribute changes via `setServerElementLoader`.
 * The property is used only at creation time.
 */
export class GemServerElement extends HTMLElement {
  // The key corresponding to the current content
  #key?: string;

  constructor() {
    super();
    // Sets the same attribute value during hydration. Retrieves the value only when it changes. Retrieves the value at mount time if not already mounted.
    new MutationObserver((records) => {
      if (!this.isConnected) return;
      if (records.some(({ attributeName, oldValue }) => this.getAttribute(attributeName!) !== oldValue)) this.#load();
    }).observe(this, { attributes: true, attributeOldValue: true });
  }

  #load = async () => {
    const params = getServerElementParams(this);
    if (params.key === this.#key) return;
    this.#key = params.key;
    const source = await loadServerElement(params);
    // There is already an updated request
    if (params.key !== this.#key || !source) return;
    fillServerContent(this, source);
  };

  connectedCallback() {
    if (this.hasAttribute(SSR_SERVER)) {
      this.removeAttribute(SSR_SERVER);
      this.#key = getServerElementParams(this).key;
      return;
    }
    // No content in the server-side conditional branch. It will be removed during hydration and retrieved again during display.
    if (this.closest(`[${SSR_HIDDEN}]`)) return;
    // Will not re-acquire when the key does not change
    this.#load();
  }
}
