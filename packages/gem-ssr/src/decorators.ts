import type { GemElement } from '@mantou/gem';
import { isServer } from '@mantou/gem/lib/server';

import type { LazyOptions } from './client/lazy';
import { hash } from './hash';

// During client build, classes marked with `@server()` or `@lazy()` are rewritten and used from modules imported via `server` or `lazy`.
export { defineLazy, type LazyOptions } from './client/lazy';
export { GemServerElement, waitServerElements } from './client/server-element';

// SSR output element states, value is JSON of `internals.stateList`
export const SSR_STATE = 'ssr-state';

// Shared between server and client
export const ssrContext = {
  // Elements that stream their initial template.
  streaming: new WeakSet<CustomElementConstructor>(),
  // Server-side method to be executed during rendering
  tasks: new WeakMap<GemElement, (() => Promise<unknown>)[]>(),
  // Elements that have executed a server-side method need to output their status.
  stateElements: new WeakSet<GemElement>(),
  // Elements that just restored SSR state have this flag removed after the first effect pass.
  restoredElements: new WeakSet<GemElement>(),
  // Async content awaited during rendering, e.g., gemkit loading routes. Output element's content upon completion, without outputting state. Set before element mounting
  waits: new WeakMap<GemElement, Promise<unknown>>(),
};

/** `server`: server-side elements, `lazy`: lazy views, `client`: client-side elements */
export type ServerElementKind = 'server' | 'lazy' | 'client';

const SERVER_ELEMENT = Symbol('gem-ssr-server-element');

/** The type of an element class annotated with `@server()`, `@lazy()`, or `@client()`. Returns `undefined` if unannotated. */
export function getServerElementKind(cls: object): ServerElementKind | undefined {
  return (cls as any)[Symbol.metadata]?.[SERVER_ELEMENT];
}

/**
 * The key for server-only elements is generated from the tag name, attribute, and property, and remains consistent between server and client.
 * Used to fetch server-rendered HTML when navigating from the client side.
 */
export function getServerElementKey(tag: string, attrs: Record<string, string>, props: Record<string, unknown>) {
  const sort = (obj: object) => Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : 1));
  return `${tag}:${hash(JSON.stringify([sort(attrs), sort(props)]))}`;
}

type MemberContext<T, V extends (this: T, ...args: any) => any> =
  | ClassFieldDecoratorContext<T, V>
  | ClassMethodDecoratorContext<T, V>;

/**
 * Used on methods or fields: executed and awaited during server-side rendering. The resulting state is output to the page (supports only JSON values)
 *
 * When the client executes is determined by other decorators, such as `@mounted()`, `@effect()`.
 * Elements restored to SSR state are skipped during execution in the first effect.
 *
 * Used on element classes: server-only elements, output only HTML. Client does not load the element code or hydrate it.
 * Code can be executed solely on the server side (e.g. `node:fs`).
 * Requires `unplugin-gem` (or `swc-plugin-gem`) SSR option to rewrite element modules during client build
 *
 * @example
 * ```ts
 * @server()
 * @mounted()
 * #init = async () => this.#state({ list: await fetchList() });
 * ```
 */
type ServerDecorator = {
  <T extends GemElement, V extends (this: T, ...args: any[]) => any>(
    value: V | undefined,
    context: MemberContext<T, V>,
  ): any;
  (value: abstract new (...args: any[]) => GemElement, context: ClassDecoratorContext): void;
};

export function server(): ServerDecorator {
  return (value: any, context: MemberContext<GemElement, any> | ClassDecoratorContext): any => {
    if (context.kind === 'class') {
      context.metadata[SERVER_ELEMENT] = 'server' satisfies ServerElementKind;
      return;
    }
    context.addInitializer(function (this: GemElement) {
      if (!isServer) return;
      const fn = async () => context.access.get.call(this, this).call(this);
      ssrContext.tasks.set(this, [...(ssrContext.tasks.get(this) || []), fn]);
    });
    const wrap = (fn: (...args: any[]) => any) =>
      function (this: GemElement, ...args: any[]) {
        // The state has been restored based on the result after the server-side execution.
        if (!isServer && ssrContext.restoredElements.has(this)) return;
        return fn.apply(this, args);
      };
    return context.kind === 'method' ? wrap(value) : wrap;
  };
}

/**
 * Opt an async element into native HTML streaming. Register ordinary elements after parsing the document.
 * The initial template is replaced by the completed element. Requires `render` with `nativeStreaming`.
 */
export function stream() {
  return (value: CustomElementConstructor) => {
    if (isServer) ssrContext.streaming.add(value);
  };
}

/**
 * Lazy view: Server-rendered, client-side element code loaded and hydrated only when `on` option is triggered (by default, on user interaction).
 * When created on the client, fetch HTML from the server first.
 *
 * Element code will be bundled into the client (as a separate chunk) and can only use code that is shared between the browser and server.
 * Requires `unplugin-gem` (or `swc-plugin-gem`) SSR option to rewrite element modules during client build.
 * The rewritten module needs to know `options`, so it must be a literal.
 *
 * @example
 * ```ts
 * @customElement('app-like-button')
 * @lazy({ on: 'visible' })
 * class AppLikeButtonElement extends GemElement {}
 * ```
 */
export function lazy(_options?: LazyOptions) {
  return (_value: abstract new (...args: any[]) => GemElement, context: ClassDecoratorContext) => {
    context.metadata[SERVER_ELEMENT] = 'lazy' satisfies ServerElementKind;
  };
}

/**
 * Client-only elements: Server only outputs tags (attributes and child content). Client renders normally without hydration.
 * Code in the module can be used only in the browser environment (e.g., accessing `localStorage` at the top level).
 * Requires `unplugin-gem` (or `swc-plugin-gem`) SSR option to replace element modules with empty modules during server-side build.
 * So no other exports or elements are allowed in the module.
 *
 * @example
 * ```ts
 * @customElement('app-editor')
 * @client()
 * class AppEditorElement extends GemElement {}
 * ```
 */
export function client() {
  return (_value: abstract new (...args: any[]) => GemElement, context: ClassDecoratorContext) => {
    context.metadata[SERVER_ELEMENT] = 'client' satisfies ServerElementKind;
  };
}
