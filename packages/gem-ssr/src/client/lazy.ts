import { SSR_SERVER } from '../constants';
import { SSR_STATE } from '../decorators';
import { fillServerContent, getServerElementParams, loadServerElement } from './server-element';

export interface LazyOptions {
  /**
   * When does the element loading code execute? Does it also load and replay the triggering load event during user interactions prior to this?
   * - `interaction`: when user interaction occurs
   * - `load`: After the page is loaded (post `load` event), when the browser is idle.
   * - `visible`: when the element enters the viewport
   * @default 'interaction'
   */
  on?: 'interaction' | 'load' | 'visible';
}

// Load lazy view elements on user interaction and replay the event that triggered loading.
const INTERACTION_EVENTS = ['pointerdown', 'click', 'focusin', 'keydown', 'input'];

export const lazyElements = new Map<string, { load: () => Promise<unknown>; on: NonNullable<LazyOptions['on']> }>();
export const loading = new Map<string, Promise<unknown>>();

const isPlaceholder = (ele: Element) => ele.getAttribute(SSR_SERVER) === 'pending';

function loadElement(tag: string) {
  if (!loading.has(tag)) {
    const { load } = lazyElements.get(tag)!;
    // Defining a tag upgrades every instance, including any unfinished siblings.
    if (document.readyState === 'loading' && document.querySelector(`${tag}[${SSR_SERVER}="pending"]`)) {
      const parsed = new Promise<void>((resolve) =>
        document.addEventListener('DOMContentLoaded', () => resolve(), { once: true }),
      );
      loading.set(tag, parsed.then(load));
    } else {
      loading.set(tag, load());
    }
  }
  return loading.get(tag)!;
}

let pageLoaded: Promise<void> | undefined;

/** After the `load` event, avoid competing with other page resources when the browser is idle. */
function whenPageLoaded() {
  pageLoaded ||= new Promise<void>((resolve) => {
    // https://bugs.webkit.org/show_bug.cgi?id=285049
    const idle = () => setTimeout(resolve);
    if (document.readyState === 'complete') idle();
    else window.addEventListener('load', idle, { once: true });
  });
  return pageLoaded;
}

let intersectionObserver: IntersectionObserver | undefined;

function observeVisible(ele: Element) {
  intersectionObserver ||= new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      intersectionObserver!.unobserve(target);
      loadElement(target.localName);
    }
  });
  intersectionObserver.observe(ele);
}

/** Load elements with server-side rendering (or pre-filled server-side content) according to the `on` option. */
function scheduleLoad(ele: Element) {
  const tag = ele.localName;
  if (customElements.get(tag) || isPlaceholder(ele)) return;
  const { on } = lazyElements.get(tag)!;
  if (on === 'load') whenPageLoaded().then(() => loadElement(tag));
  if (on === 'visible') observeVisible(ele);
}

/** Elements rendered on the server, including those in open ShadowRoots (e.g., declarative Shadow DOM). */
function queryDeep(root: ParentNode, tag: string, result: Element[] = []) {
  for (const ele of root.querySelectorAll('*')) {
    if (ele.localName === tag && !isPlaceholder(ele)) result.push(ele);
    if (ele.shadowRoot) queryDeep(ele.shadowRoot, tag, result);
  }
  return result;
}

const isLazy = (node: unknown): node is Element =>
  node instanceof Element &&
  lazyElements.has(node.localName) &&
  !customElements.get(node.localName) &&
  !isPlaceholder(node);

async function onInteraction(event: Event) {
  const path = event.composedPath();
  const host = path.find(isLazy);
  if (!host) return;
  // Redispatch after loading to prevent other listeners from receiving it twice.
  // Synthetic `click` events also trigger the default behavior (e.g., link navigation). Default behavior for other events (e.g., input) must be preserved.
  event.stopImmediatePropagation();
  if (event.type === 'click') event.preventDefault();
  await loadElement(host.localName);
  // No listeners on the element before loading. Redispatch to the original target
  path[0].dispatchEvent(new (event.constructor as typeof Event)(event.type, event));
}

/**
 * Elements created by the client (e.g., client navigation) that contain no server-rendered content are fetched just like server-only elements.
 * Then, like server-rendered elements, load the element code and hydrate it according to the `on` option.
 */
async function fillElement(ele: Element) {
  await fillContent(ele);
  scheduleLoad(ele);
}

async function fillContent(ele: Element) {
  // Server-rendered content is already present, such as lazy view elements nested within fetched content.
  if (ele.hasAttribute(SSR_SERVER)) return;
  const source = await loadServerElement(getServerElementParams(ele));
  // User interaction already loaded the element code while fetching, so the client has already rendered it.
  if (!source || customElements.get(ele.localName)) return;
  // State is restored upon hydration and marked as removed upon upgrade. Elements are not reacquired during movement.
  for (const name of [SSR_STATE, SSR_SERVER]) {
    const value = source.getAttribute(name);
    if (value !== null) ele.setAttribute(name, value);
  }
  fillServerContent(ele, source);
}

function onMutation(records: MutationRecord[]) {
  // Merge into a single selector. Each added node is queried only once.
  const selector = [...lazyElements.keys()].filter((tag) => !customElements.get(tag)).join();
  if (!selector) return;
  for (const { addedNodes } of records) {
    for (const node of addedNodes) {
      if (!(node instanceof Element)) continue;
      if (node.matches(selector)) fillElement(node);
      for (const ele of node.querySelectorAll(selector)) fillElement(ele);
    }
  }
}

// Observe only after the lazy view element is registered
let observer: MutationObserver | undefined;

/** Observe lazy view elements created by clients within the container, such as newly created ShadowRoots and hydrated containers. */
export function observeLazyRoot(root: Node) {
  observer?.observe(root, { childList: true, subtree: true });
}

function init() {
  observer = new MutationObserver(onMutation);
  for (const type of INTERACTION_EVENTS) document.addEventListener(type, onInteraction, { capture: true });
  observeLazyRoot(document);
  const { attachShadow } = Element.prototype;
  Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
    const root = attachShadow.call(this, init);
    observeLazyRoot(root);
    return root;
  };
}

/**
 * Register lazy view elements. During client construction, elements modules marked with `@lazy()` are rewritten to invoke this method, with `options` being the parameters of `@lazy()`.
 *
 * Load element code via the `on` option, with client-created elements first retrieving HTML from the server.
 */
export function defineLazy(tag: string, load: () => Promise<unknown>, { on = 'interaction' }: LazyOptions = {}) {
  lazyElements.set(tag, { load, on });
  if (lazyElements.size === 1) init();
  if (on === 'load') {
    whenPageLoaded().then(() => {
      if (queryDeep(document, tag).length) loadElement(tag);
    });
  }
  if (on === 'visible') queryDeep(document, tag).forEach(observeVisible);
}
