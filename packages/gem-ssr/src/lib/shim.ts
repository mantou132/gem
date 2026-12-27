import { AsyncLocalStorage } from 'node:async_hooks';

// The server does not create a DOM tree, providing only the minimal API required for Gem loading and element instantiation.

class SSRNode extends EventTarget {
  parentNode: SSRNode | null = null;
  textContent = '';

  // Elements are not actually mounted. Only `disconnectedCallback` will perform cleanup.
  get isConnected() {
    return false;
  }

  // No node tree
  get children() {
    return [];
  }

  getRootNode(): SSRNode {
    return this.parentNode ? this.parentNode.getRootNode() : this;
  }

  append(...nodes: SSRNode[]) {
    for (const node of nodes) node.parentNode = this;
  }

  prepend(...nodes: SSRNode[]) {
    this.append(...nodes);
  }
}

class SSRShadowRoot extends SSRNode {
  adoptedStyleSheets: CSSStyleSheet[] = [];
  host: SSRElement;
  mode: ShadowRootMode;
  delegatesFocus: boolean;
  serializable: boolean;
  clonable: boolean;
  slotAssignment: SlotAssignmentMode;
  /** Output as Shadow DOM content when the template returns `undefined`, without parsing or escaping. */
  innerHTML = '';

  constructor(host: SSRElement, init: ShadowRootInit) {
    super();
    this.host = host;
    this.mode = init.mode;
    this.delegatesFocus = !!init.delegatesFocus;
    this.serializable = !!init.serializable;
    this.clonable = !!init.clonable;
    this.slotAssignment = init.slotAssignment || 'named';
  }

  getRootNode() {
    return this;
  }

  // No node tree
  querySelector() {
    return null;
  }

  querySelectorAll() {
    return [];
  }
}

class SSRElement extends SSRNode {
  localName: string;
  shadowRoot: SSRShadowRoot | null = null;
  /** When the template of a light DOM element returns `undefined`, it is output as content without parsing or escaping. */
  innerHTML = '';
  #attributes = new Map<string, string>();

  constructor(localName = '') {
    super();
    this.localName = localName;
  }

  get tagName() {
    return this.localName.toUpperCase();
  }

  // Use `this.attributes.foo` to check if the attribute exists.
  get attributes() {
    return Object.fromEntries([...this.#attributes].map(([name, value]) => [name, { name, value }]));
  }

  getAttributeNames() {
    return [...this.#attributes.keys()];
  }

  getAttribute(name: string) {
    return this.#attributes.get(name) ?? null;
  }

  hasAttribute(name: string) {
    return this.#attributes.has(name);
  }

  setAttribute(name: string, value: string) {
    this.#attributes.set(name, String(value));
  }

  removeAttribute(name: string) {
    this.#attributes.delete(name);
  }

  toggleAttribute(name: string, force?: boolean) {
    const value = force ?? !this.#attributes.has(name);
    value ? this.#attributes.set(name, '') : this.#attributes.delete(name);
    return value;
  }

  attachShadow(init: ShadowRootInit) {
    this.shadowRoot = new SSRShadowRoot(this, init);
    return this.shadowRoot;
  }

  attachInternals() {
    const { shadowRoot } = this;
    return { states: new Set<string>(), shadowRoot };
  }
}

const registry = new Map<string, CustomElementConstructor>();
const names = new Map<CustomElementConstructor, string>();

class SSRHTMLElement extends SSRElement {
  constructor() {
    super(names.get(new.target as unknown as CustomElementConstructor));
  }
}

class SSRTemplateElement extends SSRElement {}

// The server does not observe changes
class SSRObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

class SSRCSSStyleSheet {
  media: { mediaText: string };
  cssText = '';

  constructor({ media = '' }: CSSStyleSheetInit = {}) {
    this.media = { mediaText: media as string };
  }

  replaceSync(text: string) {
    this.cssText = text;
  }
}

class SSRDocument extends SSRNode {
  title = '';
  adoptedStyleSheets: CSSStyleSheet[] = [];
  documentElement = new SSRElement('html');
  head = new SSRElement('head');
  body = new SSRElement('body');

  createElement(localName: string) {
    return new SSRElement(localName);
  }

  createComment() {
    return new SSRNode();
  }

  createTreeWalker() {
    return { currentNode: null, nextNode: () => null };
  }

  querySelector() {
    return null;
  }
}

const requestScope = new AsyncLocalStorage<WeakMap<object, any>>();

// Each request has isolated data. Use `global` (e.g., at module top level) when not within a request.
function getScoped<T extends object>(global: T, init: () => T): T {
  const scope = requestScope.getStore();
  if (!scope) return global;
  if (!scope.has(global)) scope.set(global, init());
  return scope.get(global);
}

/**
 * Executed in independent request scopes. Global state such as store, history, and location remains isolated between requests.
 *
 * Using the current request scope when a request is already in progress
 */
export function runInRequest<T>(fn: () => T) {
  return requestScope.getStore() ? fn() : requestScope.run(new WeakMap(), fn);
}

const globalNavigation = { url: new URL('http://localhost/'), state: null as unknown };

// Current request URL and history state
const getNavigation = () => getScoped(globalNavigation, () => ({ ...globalNavigation }));

/** Set the URL for the request */
export function setLocation(href: string) {
  const navigation = getNavigation();
  navigation.url = new URL(href, navigation.url);
}

const location = {
  get href() {
    return getNavigation().url.href;
  },
  get origin() {
    return getNavigation().url.origin;
  },
  get protocol() {
    return getNavigation().url.protocol;
  },
  get host() {
    return getNavigation().url.host;
  },
  get hostname() {
    return getNavigation().url.hostname;
  },
  get port() {
    return getNavigation().url.port;
  },
  get pathname() {
    return getNavigation().url.pathname;
  },
  get search() {
    return getNavigation().url.search;
  },
  get hash() {
    return getNavigation().url.hash;
  },
  toString() {
    return getNavigation().url.href;
  },
};

// Only one historical record exists; Gem takes over `pushState` and `replaceState`, so mutual calls are not allowed.
function setState(state: unknown, href?: string) {
  getNavigation().state = state;
  if (href) setLocation(href);
}

const history = {
  length: 1,
  get state() {
    return getNavigation().state;
  },
  pushState(state: unknown, _: string, href?: string) {
    setState(state, href);
  },
  replaceState(state: unknown, _: string, href?: string) {
    setState(state, href);
  },
  back() {},
  forward() {},
  go() {},
};

/**
 * Node.js 25's built-in `localStorage` throws an error when `--localstorage-file` is not specified, and when specified, all requests share the same instance.
 * Replace with memory storage dedicated to each request
 */
class SSRStorage {
  #global = new Map<string, string>();

  get #data() {
    return getScoped(this.#global, () => new Map());
  }

  get length() {
    return this.#data.size;
  }

  key(index: number) {
    return [...this.#data.keys()][index] ?? null;
  }

  getItem(key: string) {
    return this.#data.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.#data.set(key, String(value));
  }

  removeItem(key: string) {
    this.#data.delete(key);
  }

  clear() {
    this.#data.clear();
  }
}

const window = new EventTarget();

Object.defineProperties(globalThis, {
  Storage: { value: SSRStorage, configurable: true, writable: true },
  localStorage: { value: new SSRStorage(), configurable: true, writable: true },
  sessionStorage: { value: new SSRStorage(), configurable: true, writable: true },
});

Object.assign(globalThis, {
  window: globalThis,
  document: new SSRDocument(),
  Node: SSRNode,
  Comment: SSRNode,
  Text: SSRNode,
  HTMLTemplateElement: SSRTemplateElement,
  MutationObserver: SSRObserver,
  ResizeObserver: SSRObserver,
  IntersectionObserver: SSRObserver,
  // The server cannot detect browser capabilities.
  CSS: { supports: () => false, escape: (s: string) => s.replace(/[^\w-]/g, (c) => `\\${c}`) },
  Element: SSRElement,
  HTMLElement: SSRHTMLElement,
  SVGElement: SSRElement,
  ShadowRoot: SSRShadowRoot,
  Document: SSRDocument,
  CSSStyleSheet: SSRCSSStyleSheet,
  customElements: {
    define(name: string, cls: CustomElementConstructor) {
      registry.set(name, cls);
      names.set(cls, name);
    },
    get: (name: string) => registry.get(name),
    getName: (cls: CustomElementConstructor) => names.get(cls) ?? null,
    whenDefined: async (name: string) => registry.get(name),
  },
  location,
  history,
  addEventListener: window.addEventListener.bind(window),
  removeEventListener: window.removeEventListener.bind(window),
  dispatchEvent: window.dispatchEvent.bind(window),
  requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now())),
  cancelAnimationFrame: clearTimeout,
  matchMedia: (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }),
  // Put Gem into SSR mode and return the current request scope so Gem can isolate global state per request.
  __GEM_SSR__: () => requestScope.getStore(),
});
