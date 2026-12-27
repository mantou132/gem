// All SSR-related functionalities are located here.
//
// `@mantou/gem-ssr` provides `__GEM_SSR__` before loading Gem, returning the current request scope.
// During client build, `unplugin-gem` replaces `globalThis.__GEM_SSR__` with `undefined`, causing SSR code to be minified and removed.

import type { GemElement } from './reactive';

const { get, set, has, deleteProperty, defineProperty, getOwnPropertyDescriptor, ownKeys } = Reflect;

const getRequestScope: (() => WeakMap<object, any> | undefined) | undefined = (globalThis as any).__GEM_SSR__;

/** SSR updates synchronously and skips effects. */
export const isServer = !!getRequestScope;

/** SSR hook for integrating with Gem, with `@mantou/gem-ssr` configured separately for the server and client sides. */
export const ssrHooks: {
  /** Render element content; return `true` to skip rendering: server aggregates template, client hydrates */
  render?: (value: unknown, container: HTMLElement | DocumentFragment) => boolean;
  /** Called before element mounting; returns `true` to defer mounting, and subsequently calls `connect` to mount: client resumes state, waiting for parent template hydration. */
  connect?: (ele: GemElement, connect: () => void) => boolean;
  /** Create a store with a key, return initial value: client restores the server's value */
  createStore?: (key: string) => object | undefined;
  /** Update store with key: server records, rendered and output to page. */
  updateStore?: (key: string, store: object) => void;
} = {};

/**
 * Returns the value corresponding to `key` in the current request. Initializes via `init` on first access.
 * Return `key` itself when not present in the request (including from client)
 */
export const getRequestValue: <T extends object>(key: T, init: () => T) => T = getRequestScope
  ? (key, init) => {
      const scope = getRequestScope();
      if (!scope) return key;
      if (!scope.has(key)) scope.set(key, init());
      return scope.get(key);
    }
  : (key) => key;

/**
 * During SSR, read and write operations on objects are redirected to a copy of the current request. The copy is shallow-copied from the original object upon first access.
 *
 * Nested objects are not copied. In-place modifications affect all requests. Instead, replace the top-level property, e.g. `store({ list: [...store.list, item] })`.
 */
export const isolate: <T extends object>(target: T) => T = getRequestScope
  ? (target) => {
      const copy = () => ({ ...target });
      const current = () => getRequestValue(target, copy);
      return new Proxy(target, {
        get: (_, key) => get(current(), key),
        set: (_, key, value) => set(current(), key, value),
        has: (_, key) => has(current(), key),
        deleteProperty: (_, key) => deleteProperty(current(), key),
        defineProperty: (_, key, descriptor) => defineProperty(current(), key, descriptor),
        getOwnPropertyDescriptor: (_, key) => getOwnPropertyDescriptor(current(), key),
        ownKeys: () => ownKeys(current()),
      });
    }
  : (target) => target;
