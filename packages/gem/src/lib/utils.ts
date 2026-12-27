import { getRequestValue } from './server';

const { assign, fromEntries, entries, keys, defineProperty, hasOwn } = Object;

// Cannot find call stack with native Chrome
function queueMicrotask(cb: () => void) {
  Promise.resolve().then(cb);
}

const microtaskSet = new Set<() => void>();
const createMicrotaskSet = () => new Set<() => void>();
export function addMicrotask(func: () => void) {
  // The same function must be executed for different requests during SSR.
  const taskSet = getRequestValue(microtaskSet, createMicrotaskSet);
  if (taskSet.has(func)) return;
  queueMicrotask(() => {
    taskSet.delete(func);
    func();
  });
  taskSet.add(func);
}

type OverrideFn = {
  name: never;
  apply: never;
  call: never;
  bind: never;
  toString: never;
  prototype: never;
  length: never;
  arguments: never;
  caller: never;
  [Symbol.hasInstance]: never;
  [Symbol.metadata]: never;
};

// The inherited `name` and `length` are read-only. Direct assignment will throw an error. They must first be defined as own properties.
export function assignState(state: any, payload: any) {
  for (const key of ['name', 'length']) {
    if (payload && hasOwn(payload, key)) {
      defineProperty(state, key, { value: payload[key], writable: true, enumerable: true, configurable: true });
    }
  }
  assign(state, payload);
}

// Note that typeof state === 'function' but has no Function methods or properties
export function createUpdater<T, Fn = (payload?: Partial<T>) => any>(initState: T, fn: Fn) {
  const state: any = fn;
  // Overriding `call` also triggers https://github.com/vitejs/vite/issues/18540.
  // setPrototypeOf(state, null);
  delete state.name;
  delete state.length;
  assignState(state, initState);
  // TS does not allow direct Omit of properties from a Fn type.
  // Can only use the ts plugin to remove excess auto-completion items
  return state as Fn & Omit<OverrideFn, keyof T> & T;
}

export type Updater<T, Fn = (payload?: Partial<T>) => any> = ReturnType<typeof createUpdater<T, Fn>>;

type Params = Record<string, string>;
type Matcher = (path: string) => Params | null | undefined;

const UNNAMED_PARAM_PREFIX = '_';

// Convert to regex when `URLPattern` is not supported
// '/test/:a' /^\/test\/(?<a>[^/]+)$/
// '/test/:a/b' /^\/test\/(?<a>[^/]+)\/b$/
// '/test/*' /^\/test\/(?<_0>.*)$/
// '/test/:a/*' /^\/test\/(?<a>[^/]+)\/(?<_0>.*)$/
// '/test/*/:b' /^\/test\/(?<_0>.*)\/(?<b>[^/]+)$/
function createRegExpMatcher(pattern: string): Matcher {
  let i = 0;
  const source = pattern.replace(/:[^/$]+|\*/g, (name) =>
    name === '*' ? `(?<${UNNAMED_PARAM_PREFIX}${i++}>.*)` : `(?<${name.slice(1)}>[^/]+)`,
  );
  const reg = new RegExp(`^${source}$`);
  return (path) => {
    const result = path.match(reg);
    if (!result) return null;
    const params: Params = {};
    for (const key in result.groups) {
      params[key.startsWith(UNNAMED_PARAM_PREFIX) ? key.slice(1) : key] = result.groups[key];
    }
    return params;
  };
}

// Part of the pattern starting with 'pattern' that does not contain parameters or special characters
const LITERAL_PREFIX = /^[\w\-./~]*/;

// The creation and `exec` of `URLPattern` are slow. Compare directly without parameters, otherwise first check the fixed prefix.
function createMatcher(pattern: string): Matcher {
  const literal = LITERAL_PREFIX.exec(pattern)![0];
  if (literal === pattern) return (path) => (path === pattern ? {} : null);
  // The pattern of the root layout
  if (pattern === '*') return (path) => ({ 0: path });
  if (!globalThis.URLPattern) return createRegExpMatcher(pattern);
  const urlPattern = new URLPattern({ pathname: pattern });
  // The `/` before the parameter may be optional, for example, `/a/:b?` matches `/a`
  const prefix = literal.replace(/\/$/, '');
  return (path) =>
    path.startsWith(prefix) ? (urlPattern.exec({ pathname: path })?.pathname.groups as Params | undefined) : null;
}

// Route definitions limit the number of distinct patterns.
const matchers = new Map<string, Matcher>();

/**
 * - Case sensitive
 * - Return params when match succeeds
 * - When ending with `/`, allow paths without a trailing `/`.
 * - The params name matched by `*` is named as a number.
 *
 * @example
 * ```js
 * matchPath(`/a/b/:c/:d`,`/a/b/1/2`);
 * matchPath(`/a/b/:c/:d`,`/a/b/1/2/`);
 * matchPath(`/a/b/*`,`/a/b/1/2/`);
 * ```
 */
export function matchPath(pattern: string, path: string) {
  let match = matchers.get(pattern);
  if (!match) matchers.set(pattern, (match = createMatcher(pattern)));
  return match(path) || match(`${path}/`) || null;
}

// Generate a path from the route, excluding basePath. Parameters matched can be directly used for redirection without encoding.
// Number wildcards in the same order as matchPath. For example, /a/*/:b/* maps to /a/:0/:b/:1.
export function createPath(pattern: string, params?: Params) {
  if (!pattern.includes(':') && !pattern.includes('*')) return pattern;
  let i = 0;
  return pattern.replace(/:[\p{ID_Continue}$]+|\*/gu, (token) => {
    const key = token === '*' ? i++ : token.slice(1);
    return params && hasOwn(params, key) ? params[key] : `:${key}`;
  });
}

// Do not encode hash for comparison
export function absoluteLocation(currentPath = '', relativePath = '') {
  const { pathname, search, hash } = new URL(relativePath, location.origin + currentPath);
  return pathname + search + decodeURIComponent(hash);
}

export type NonPrimitive = object;

export function addListener<T extends EventTarget, A extends Parameters<T['addEventListener']>>(
  target: T,
  type: A[0],
  listener: A[1],
  options?: A[2],
) {
  target.addEventListener(type, listener, options);
  return () => target.removeEventListener(type, listener, options);
}

interface LinkedListEventMap {
  start: Event;
  end: Event;
}
export interface LinkedListItem<T> {
  value: T;
  prev?: LinkedListItem<T>;
  next?: LinkedListItem<T>;
}

export class LinkedList<T = any> extends EventTarget {
  declare addEventListener: <K extends keyof LinkedListEventMap>(
    type: K,
    listener: (this: LinkedList<T>, ev: LinkedListEventMap[K]) => any,
    options?: boolean | AddEventListenerOptions,
  ) => void;

  #map = new Map<T, LinkedListItem<T>>();
  #firstItem?: LinkedListItem<T>;
  #lastItem?: LinkedListItem<T>;

  #delete(value: T) {
    const existItem = this.#map.get(value);
    if (existItem) {
      if (existItem.prev) {
        existItem.prev.next = existItem.next;
      } else {
        this.#firstItem = existItem.next;
      }
      if (existItem.next) {
        existItem.next.prev = existItem.prev;
      } else {
        this.#lastItem = existItem.prev;
      }
      this.#map.delete(value);
    }
    return existItem;
  }

  get size() {
    return this.#map.size;
  }

  get first() {
    return this.#firstItem;
  }

  get last() {
    return this.#lastItem;
  }

  isSuperLinkOf(subLink: LinkedList<T>, allowGap = false) {
    let subItem = subLink.first;
    if (!subItem) return true;
    let item = allowGap ? this.#firstItem : this.find(subItem.value);
    while (item && subItem) {
      if (item.value === subItem.value) subItem = subItem.next;
      else if (!allowGap) return false;
      item = item.next;
    }
    return !subItem;
  }

  find(value: T) {
    return this.#map.get(value);
  }

  /**
   * Add to the end. When existing, remove the old item.
   * If it's the first addition, the start event is triggered before addition. To avoid duplicate event handling logic.
   */
  add(value: T) {
    if (!this.#lastItem) {
      this.dispatchEvent(new CustomEvent('start'));
    }
    const item: LinkedListItem<T> = this.#delete(value) || { value };
    item.prev = this.#lastItem;
    if (item.prev) {
      item.prev.next = item;
    }
    item.next = undefined;
    this.#lastItem = item;
    if (!this.#firstItem) {
      this.#firstItem = item;
    }
    this.#map.set(value, item);
  }

  /** Trigger the end event immediately when this element is removed and no other elements remain. */
  delete(value: T) {
    const deleteItem = this.#delete(value);
    if (!this.#firstItem) {
      this.dispatchEvent(new CustomEvent('end'));
    }
    return deleteItem;
  }

  clear() {
    this.#map.clear();
    this.#firstItem = this.#lastItem = undefined;
  }

  /** Get the head element, which will also remove it from the list. */
  get(): T | undefined {
    const firstItem = this.#firstItem;
    if (!firstItem) return;
    this.delete(firstItem.value);
    return firstItem.value;
  }
}

export class PropProxyMap<T extends NonPrimitive, V = unknown> extends WeakMap<T, Record<string, V>> {
  get(ele: T) {
    let proxy = super.get(ele);
    if (!proxy) {
      proxy = {};
      this.set(ele, proxy);
    }
    return proxy;
  }
}

export class QueryString extends URLSearchParams {
  // support `{ key: ObjectValue }`
  concat(param: any) {
    let query: any;
    if (typeof param === 'string') {
      query = fromEntries(new URLSearchParams(param).entries());
    } else {
      query = param;
    }
    entries(query).forEach(([key, value]) => {
      this.append(key, this.#stringify(value));
    });
  }

  #stringify = (value: any) => (typeof value === 'string' ? value : JSON.stringify(value));

  setAny(key: string, value: any) {
    if (Array.isArray(value)) {
      this.delete(key);
      value.forEach((e) => this.append(key, this.#stringify(e)));
    } else {
      const v = this.#stringify(value);
      v ? this.set(key, v) : this.delete(key);
    }
  }

  #parse = (value: any) => {
    if (!value) return null;
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  };

  getAny(key: string) {
    return this.getAnyAll(key)[0];
  }

  getAnyAll(key: string) {
    return this.getAll(key)
      .filter((e) => e !== '')
      .map((e) => this.#parse(e));
  }

  toString() {
    const string = super.toString();
    return string ? `?${string}` : '';
  }

  toJSON() {
    return this.toString();
  }
}

/**
 * Write plain text, for IDE HTML highlighting only
 *
 * Unlike lit-html's `html` template function, writing attributes requires manually adding quotes and performing HTML encoding yourself.
 */
export function raw(arr: TemplateStringsArray, ...args: any[]) {
  return arr.reduce((prev, current, index) => prev + (args[index - 1] ?? '') + current);
}

// For highlighting when referencing a class in HTML. Provides only highlighting functionality.
export const styled = raw;

export function randomStr(len = 5): string {
  const str = Math.random()
    .toString(36)
    .slice(2, 2 + len);
  if (str.length < len) return str + randomStr(len - str.length);
  return str;
}

export function camelToKebabCase(str: string) {
  return str.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

export function kebabToCamelCase(str: string) {
  return str.replace(/-(.)/g, (_substr, $1: string) => $1.toUpperCase());
}

export function cleanObject<T extends Record<string, unknown>>(o: T) {
  keys(o).forEach((key: keyof T) => {
    delete o[key];
  });
  return o;
}

export class GemError extends Error {
  constructor(msg: string) {
    super(msg);
    this.message = `gem: ${this.message}`;
  }
}

export function isArrayChange(newValues: any[], oldValues: any[]) {
  const length = newValues.length;
  if (oldValues.length !== length) return true;
  for (let i = 0; i < length; i++) {
    if (newValues[i] !== oldValues[i]) return true;
  }
  return false;
}

export function objectMapToString<T = any>(
  object: Record<string, T>,
  separate: string,
  toStr: (key: string, value: T) => string,
) {
  let result = separate;
  for (const key in object) {
    const s = toStr(key, object[key]);
    result += s ? s + separate : '';
  }
  return result;
}

// Wait: Typescript lib dom CSSStyleDeclaration anchor position
type StyleProp = keyof CSSStyleDeclaration | `--${string}` | 'positionAnchor' | 'anchorDefault' | 'anchorName';

export type StyleObject = Partial<Record<StyleProp, string | number | false | undefined | null>>;

// WebKit properties not supported
export function styleMap(object: StyleObject) {
  return objectMapToString(object, ';', (key, value) =>
    value || value === 0 ? `${camelToKebabCase(key)}:${value}` : '',
  );
}

export function classMap(object: Record<string, string | number | boolean | undefined | null>) {
  return objectMapToString(object, ' ', (key, value) => (value ? key : ''));
}

export const partMap = classMap;

// https://developer.mozilla.org/en-US/docs/Web/HTML/Global_attributes/exportparts
export function exportPartsMap(object: Record<string, string | boolean | undefined | null>) {
  return objectMapToString(object, ',', (key, value) =>
    value === true || key === value ? key : value ? `${key}:${value}` : '',
  );
}
