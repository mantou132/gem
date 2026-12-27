// biome-ignore-all lint/plugin/no_this_effect: Compliance with lifecycle

import type * as Lit from './lit-html';
import { isServer, ssrHooks } from './server';
import type { Store } from './store';
import { connect } from './store';
import {
  addListener,
  addMicrotask,
  assignState,
  createUpdater,
  GemError,
  isArrayChange,
  LinkedList,
  randomStr,
  raw,
  type Updater,
} from './utils';

export let html = ((arr: TemplateStringsArray, ...args: any[]) =>
  raw(arr, ...args.map((e) => (e instanceof Element ? e.outerHTML : e)))) as unknown as typeof Lit.html;
export let render = ((value: string, container: HTMLElement | ShadowRoot) =>
  (container.innerHTML = value)) as unknown as typeof Lit.render;

export function setEngine(h: typeof Lit.html, r: typeof Lit.render) {
  html = h;
  render = r;
}

/** Render the element content through `ssrHooks.render` during SSR. */
export const _renderRoot = (value: unknown, container: HTMLElement | DocumentFragment) =>
  ssrHooks.render?.(value, container) || render(value, container);

const { assign, defineProperty } = Object;

// https://github.com/tc39/proposal-decorator-metadata
defineProperty(Symbol, 'metadata', { value: Symbol.for('Symbol.metadata') });

const execCallback = (fun: any) => typeof fun === 'function' && fun();

// Share the constructed stylesheet across copies of Gem.
export const SheetToken = Symbol.for('gem@sheetToken');
export type SheetTokenType = typeof SheetToken;
// Update element across multiple gems work
export const UpdateToken = Symbol.for('gem@update');

const BoundaryCSSState = 'gem-style-boundary';
const ElementCSSState = 'gem-element';

/** Dispatches on element when rendering fails, cancels at `@fallback` handling, and also dispatches when `@server` method fails during SSR. */
export const _RenderErrorEvent = 'gem@render-error';

// Render the stylesheet and usage count of light DOM elements in the render root, along with a function to update the render root's stylesheet.
type RootSheets = { counts: Map<CSSStyleSheet, number>; update: () => void };
const rootSheetsMap = new WeakMap<Document | ShadowRoot, RootSheets>();

class GemCSSStyleSheet extends CSSStyleSheet {
  #ele?: HTMLStyleElement;

  cssText = '';
  get element() {
    if (!this.#ele) {
      this.#ele = document.createElement('style');
      this.#ele.textContent = this.cssText;
    }
    return this.#ele;
  }
  replaceSync(text: string) {
    this.cssText = text;
    if (this.#ele) this.#ele.textContent = text;
    super.replaceSync(text);
  }
}

class GemCSSSheet {
  #content = '';
  #media = '';
  constructor(media = '') {
    this.#media = media;
  }
  setContent(v: string) {
    this.#content = v;
  }

  // Use the same stylesheet for DOM elements of the same type, with key being the element class or `this`, no need for GC.
  #sheets = new Map<any, { sheet: GemCSSStyleSheet; scope: string }>();

  #apply({ sheet, scope }: { sheet: GemCSSStyleSheet; scope: string }) {
    sheet.replaceSync(scope ? `${scope}{ ${this.#content} }` : this.#content);
  }

  getStyle(host?: HTMLElement, isEleTheme?: boolean) {
    const isLight = host && !(host as GemElement).internals?.shadowRoot;
    const key = isLight ? host.constructor : this;
    let item = this.#sheets.get(key);
    if (!item) {
      // When nesting in light dom, sub-elements need to be selected.
      // Is `> *` actually a multi-range? Are there performance issues?
      // @layer cannot be used. Two @layer declarations cannot override each other—only order matters.
      // Thus, external styles cannot override styles via element name selectors unless the styles are inserted beforehand (they will automatically reverse and apply to the end, see `adoptRootStyleSheets`).
      const scope = !isLight
        ? ''
        : isEleTheme
          ? '@scope'
          : `@scope (${host.tagName}) to (:state(${BoundaryCSSState}) > *)`;
      item = { sheet: new GemCSSStyleSheet({ media: this.#media }), scope };
      this.#sheets.set(key, item);
      this.#apply(item);
    }
    return item.sheet;
  }

  // Generally used for theme updates
  updateStyle() {
    this.#sheets.forEach((item) => this.#apply(item));
  }
}

export type Sheet<T> = { [P in keyof T]: string } & { [SheetToken]: GemCSSSheet };

/**
 *
 * Create a style sheet for `@adoptedStyle`, supporting only custom CSS properties and not style updates.
 */
export function css<T extends Record<string, string>>(media: TemplateStringsArray, ...rest: any[]): Sheet<T>;
export function css<T extends Record<string, string>>(media: string, rules: T | string): Sheet<T>;
export function css<T extends Record<string, string>>(rules: T | string): Sheet<T>;
export function css<T extends Record<string, string>>(
  mediaOrRules: T | string | TemplateStringsArray,
  ...rest: any[]
): Sheet<T> {
  let media = '';
  let rules: T | string = '';

  const rulesValue = rest.at(0);
  if (Array.isArray(mediaOrRules)) {
    rules = raw(mediaOrRules as TemplateStringsArray, ...rest);
  } else if (rulesValue !== undefined) {
    media = mediaOrRules as string;
    rules = rulesValue;
  } else {
    rules = mediaOrRules as string;
  }

  const styleSheet = new GemCSSSheet(media);
  const sheet: any = { [SheetToken]: styleSheet };
  let style = '';
  if (typeof rules === 'string') {
    style = rules;
  } else {
    Object.keys(rules).forEach((key) => {
      const isScope = key === '$';
      // For keys already containing `-`, retain the original key; support override modification.
      // In :scope, nested styles can be defined using &:xxx. This is not possible within :host() (though child content is allowed).
      sheet[key] = isScope || key.includes('-') ? key : `${key}-${randomStr()}`;
      style += `${isScope ? ':where(&:not([hidden])),:host(:where(:not([hidden])))' : `.${sheet[key]}`} {${rules[key]}}`;
    });
  }
  styleSheet.setContent(style);
  return sheet as Sheet<T>;
}

const updateRootSheets = ({ counts, update }: RootSheets, sheets: CSSStyleSheet[], value: number) => {
  let needUpdate = false;
  // Record stylesheets in reverse so `update` restores declaration order with base classes first.
  // Light DOM stylesheets are cached per element class, so each class initially contributes a contiguous group.
  sheets.toReversed().forEach((e) => {
    const count = counts.get(e) || 0;
    needUpdate ||= (value === 1 && count === 0) || (value === -1 && count === 1);
    // Do not delete immediately when count is 0, to enable detection during update if external styles are applied.
    // But as long as the stylesheet for document is mounted, it won't be garbage collected (GC). Should we perform GC during idle times?
    counts.set(e, count + value);
  });
  // Avoid redundant updates, e.g., when list items are added or removed, only update the document once during full light DOM update.
  // In SSR, distinguish between effect being forcibly executed.
  if (needUpdate) addMicrotask(update);
};

/** Add stylesheet from light DOM element to the render root, return removal function */
const adoptRootStyleSheets = (ele: HTMLElement, sheets: CSSStyleSheet[]) => {
  const root = ele.getRootNode() as ShadowRoot | Document;
  let rootSheets = rootSheetsMap.get(root);
  if (!rootSheets) {
    const counts = new Map<CSSStyleSheet, number>();
    const update = () => {
      // First locate the external stylesheet, preserving its original order.
      const externalSheets = (root.adoptedStyleSheets || []).filter((e) => !counts.has(e));
      const sheets: CSSStyleSheet[] = [];
      counts.forEach((count, sheet) => count && sheets.push(sheet));
      // Style of outer elements should be placed last to enhance priority, but only consider the first occurrence of the stylesheet.
      // CSS sheets for the same element maintain declaration order; see `updateRootSheets`.
      root.adoptedStyleSheets = [...sheets.reverse(), ...externalSheets];
    };
    rootSheets = { counts, update };
    rootSheetsMap.set(root, rootSheets);
  }
  updateRootSheets(rootSheets, sheets, 1);
  return () => updateRootSheets(rootSheets, sheets, -1);
};

/**Must be used in the field. Otherwise, the wrong instance will be read. */
export let createState: <T>(initState: T) => Updater<T>;

type GetDepFun<T> = () => T;
type EffectCallback<T> = (depValues: T, oldDepValues?: T) => any;
type EffectItem<T> = {
  callback: EffectCallback<T>;
  initialized?: boolean;
  fixed?: boolean; // No cleanup required. Added only once.
  values?: T;
  getDep?: GetDepFun<T>;
  preCallback?: any;
};

function runEffect<T>(item: EffectItem<T>, values: T) {
  execCallback(item.preCallback);
  item.preCallback = item.callback(values, item.values);
  item.values = values;
  // Set it during updates as well to prevent the async `#initEffect` from being executed repeatedly.
  item.initialized = true;
}

function execEffectList(list: EffectItem<any>[]) {
  list.forEach((item) => {
    const values = item.getDep?.();
    if (!item.getDep || !item.values || isArrayChange(item.values, values)) runEffect(item, values);
  });
}

function clearEffect(list: EffectItem<any>[]) {
  return list.filter((e) => {
    execCallback(e.preCallback);
    e.preCallback = undefined;
    e.initialized = false;
    e.values = undefined;
    return e.fixed;
  });
}

type Render = () => Lit.TemplateResult | null | undefined;
type RenderItem = { render: Render; condition?: () => boolean };

/**@internal */
export let _createTemplate: (ele: GemElement, item: RenderItem) => void;

export type Metadata = Partial<ShadowRootInit> & {
  /** Content can be styled externally. */
  penetrable?: boolean;
  /**
   * This property addresses synchronous rendering of long lists with heavy computation blocking the main thread.
   * Otherwise, consider `content-visibility: auto` and virtual scrolling.
   */
  noBlocking?: boolean;
  aria?: Partial<
    ARIAMixin & {
      /** Automatically adds tabIndex; supports `disabled` attribute */
      focusable: boolean;
    }
  >;
  // Used at instantiation; DevTools need to read it.
  observedStores?: Store<any>[];
  /** The field name corresponding to the attribute, used for setting the field in methods like `setAttribute`. */
  attrProps?: Record<string, string>;
  adoptedStyleSheets?: Sheet<unknown>[];
  // The following static field is for external reading only and has no practical function.
  observedProperties?: string[];
  observedAttributes?: string[];
  definedEvents?: string[];
  definedCSSStates?: string[];
  definedParts?: string[];
  definedSlots?: string[];
};

// global render task pool
const noBlockingTaskList = new LinkedList<() => void>();
const tick = (timeStamp = performance.now()) => {
  if (performance.now() > timeStamp + 50) return requestAnimationFrame(tick);
  const task = noBlockingTaskList.get();
  if (!task) return;
  // Proceed to execute subsequent tasks on error. Otherwise, no further tasks will be scheduled.
  try {
    task();
  } catch (err) {
    reportError(err);
  }
  tick(timeStamp);
};
noBlockingTaskList.addEventListener('start', () => addMicrotask(tick));

let currentConstructGemElement: GemElement;

type KebabCase<S extends string> = S extends `${infer Head}${infer Tail}`
  ? Tail extends Uncapitalize<Tail>
    ? `${Lowercase<Head>}${KebabCase<Tail>}`
    : `${Lowercase<Head>}-${KebabCase<Tail>}`
  : S;

export abstract class GemElement extends HTMLElement {
  /** Used to check if an attribute exists, but length/item will retrieve values from NamedNodeMap */
  declare readonly attributes: NamedNodeMap & {
    [K in keyof this as K extends keyof NamedNodeMap
      ? never
      : K extends keyof GemElement
        ? never
        : K extends Uppercase<string & K>
          ? never
          : `${KebabCase<string & K>}`]?: Attr;
  };
  #renderRoot: HTMLElement | ShadowRoot;
  #internals: ElementInternals & {
    // Unlike adoptedStyleSheets, used to define styles for a single instance
    sheets: GemCSSStyleSheet[];
    stateList: Updater<any>[];
  };
  #effectList: EffectItem<any>[] = [];
  #memoList: EffectItem<any>[] = [];
  #renderList: RenderItem[] = [];
  #isAppendReason?: boolean;
  #isMounted?: boolean;
  // Approximate value not in constructor
  #notInCons?: boolean;
  #rendering?: boolean;
  #clearStyle?: (() => void) | undefined;

  [UpdateToken]() {
    this.#scheduleUpdate();
  }

  static {
    createState = <T>(initState: T) => {
      const ele = currentConstructGemElement;
      const state = createUpdater(initState, (payload) => {
        const effect = ele.#effectList.at(0);
        // https://github.com/mantou132/gem/issues/203
        // SSR will not execute initEffect. Skip it.
        if (!isServer && ele.#isMounted && effect && !effect.initialized) {
          throw new GemError(`Don't set state sync before insert the DOM`);
        }
        assignState(state, payload);
        // Avoid infinite refreshes
        // SSR renders <gem-route>; SSR should also work in other cases.
        if (!ele.#rendering) ele.#scheduleUpdate();
      });
      ele.#internals.stateList.push(state);
      return state;
    };
    _createTemplate = (ele, item) => ele.#renderList.push(item);
  }

  constructor() {
    super();

    currentConstructGemElement = this;

    const { aria, mode, delegatesFocus, ...rest } = this.#metadata;
    const { focusable, ...internalsAria } = aria || {};

    // Custom fields in rest must not overlap with ShadowRootInit options.
    this.#renderRoot = !mode ? this : this.shadowRoot || this.attachShadow({ mode, delegatesFocus, ...rest });
    this.#internals = this.attachInternals() as GemElement['internals'];
    // The ShadowRoot added before is invisible to `ElementInternals`, for example, in a client-side view element that delays rendering server-side content.
    if (this.#renderRoot !== this && !this.#internals.shadowRoot) {
      defineProperty(this.#internals, 'shadowRoot', { value: this.#renderRoot });
    }
    this.#internals.stateList = [];
    this.#internals.sheets = [];

    assign(this.#internals, internalsAria);

    // https://stackoverflow.com/questions/43836886/failed-to-construct-customelement-error-when-javascript-file-is-placed-in-head
    // Focusable elements are generally also equipped with the disabled attribute.
    // Behave consistently with native elements. Do not trigger click events when disabled.
    let hasInitTabIndex: boolean | undefined;
    this.#effectList.push({
      fixed: true,
      getDep: () => [(this as any).disabled],
      callback: ([disabled = false]) => {
        if (hasInitTabIndex === undefined) hasInitTabIndex = this.hasAttribute('tabindex');
        this.#internals.ariaDisabled = String(disabled);
        if (focusable && !hasInitTabIndex) this.tabIndex = -Number(disabled);
        if ((focusable || delegatesFocus) && disabled) {
          return addListener(this, 'click', (e: Event) => e.isTrusted && e.stopImmediatePropagation(), {
            capture: true,
          });
        }
      },
    });
  }

  get #metadata(): Metadata {
    return (this.constructor as any)[Symbol.metadata];
  }

  get #renderItem() {
    // Search from the end onward, allowing overwrites.
    return this.#renderList.findLast((e) => !e.condition || e.condition());
  }

  get internals() {
    return this.#internals;
  }

  /**
   * After each update, check dependencies and execute corresponding side-effect callbacks.
   * */
  #execEffect = () => {
    execEffectList(this.#effectList);
  };

  /**
   * - Supports conditional rendering.
   * - Without `render`, the element displays its children.
   * - Returning `undefined` preserves the current content.
   * - Returning `null` clears the content.
   * - An empty TemplateResult renders no child content.
   * */
  #render = (item?: RenderItem) => {
    try {
      this.#rendering = true;
      execEffectList(this.#memoList);
      const isLight = this.#renderRoot === this;
      const temp = item ? item.render() : isLight ? undefined : html`<slot></slot>`;
      if (temp === undefined) return;
      // Bindings are not used in `<style>`, SSR hydration is not supported.
      const r =
        temp ??
        (isLight
          ? html`<style>@scope{&{display:none!important;}}</style>`
          : html`<style>:host{&{display:none!important;}}</style>`);
      _renderRoot(r, this.#renderRoot);
    } catch (err) {
      const evt = new CustomEvent(_RenderErrorEvent, { bubbles: true, composed: true, cancelable: true, detail: err });
      // The `@fallback` handles errors.
      if (this.dispatchEvent(evt)) throw err;
    } finally {
      this.#rendering = false;
    }
  };

  #updateCallback = () => {
    const item = this.#renderItem;
    if (
      this.#isMounted &&
      // Skip if a render function is present but no match is found.
      (item || !this.#renderList.length)
    ) {
      this.#render(item);
      if (!isServer) addMicrotask(this.#execEffect);
    }
  };

  // Elements with `@async()` are executed when idle; SSR requires synchronous execution.
  #schedule = (task: () => void) => {
    if (this.#metadata.noBlocking && !isServer) {
      noBlockingTaskList.add(task);
    } else {
      task();
    }
  };

  #update = () => this.#schedule(this.#updateCallback);

  // No update needed before mounting (e.g., property assignment in `connectedCallback`). Rendering occurs during mounting.
  #scheduleUpdate = () => {
    if (this.#isMounted) addMicrotask(this.#update);
  };

  #prepareStyle = () => {
    const { adoptedStyleSheets = [] } = this.#metadata;
    const { shadowRoot, sheets } = this.#internals;

    const clsSheets = adoptedStyleSheets.map((item) => item[SheetToken].getStyle(this));
    if (shadowRoot) {
      shadowRoot.adoptedStyleSheets = clsSheets.concat(sheets);
    } else {
      this.prepend(...sheets.map((e) => e.element));
      return adoptRootStyleSheets(this, clsSheets);
    }
  };

  /**
   * Execute side effects that haven't been initialized yet after element mounting
   * */
  #initEffect = () => {
    this.#effectList.forEach((item) => !item.initialized && runEffect(item, item.getDep?.()));
  };

  /** @lifecycle Retained for backward compatibility. Scheduled for removal. */ willMount?(): void | Promise<void>;
  /** @lifecycle Retained for backward compatibility. Scheduled for removal. */ mounted?():
    | void
    | (() => void)
    | Promise<void>;
  /** @lifecycle Retained for backward compatibility. Scheduled for removal. */ updated?(): void | Promise<void>;
  /** @lifecycle Retained for backward compatibility. Scheduled for removal. */ unmounted?(): void | Promise<void>;
  /** @lifecycle Retained for backward compatibility. Scheduled for removal. */ shouldUpdate?(): boolean;
  /** @lifecycle Retained for backward compatibility. Scheduled for removal. */ render?():
    | Lit.TemplateResult
    | null
    | undefined;
  #compat = () => {
    if (this.willMount) this.memo(this.willMount.bind(this), () => []);
    if (this.mounted) this.effect(this.mounted.bind(this), () => []);
    if (this.updated) this.effect((_, old) => old && this.updated!.apply(this));
    if (this.unmounted)
      this.effect(
        () => this.unmounted!.bind(this),
        () => [],
      );
    if (!this.#renderList.length && this.render)
      this.#renderList.push({ render: this.render.bind(this), condition: this.shouldUpdate?.bind(this) });
  };

  #disconnectStore?: (() => void)[];
  // Synchronously executed; SSR must capture rendering errors
  #connectedCallback = () => {
    if (this.#isAppendReason) {
      this.#isAppendReason = false;
      // https://github.com/mantou132/gem/issues/202
      this.#clearStyle?.();
      this.#clearStyle = this.#prepareStyle();
      return;
    }
    if (ssrHooks.connect?.(this, this.#connectedCallback)) return;
    this.#notInCons = true;
    this.#compat();

    const { observedStores, mode, penetrable } = this.#metadata;

    // https://github.com/w3c/csswg-drafts/issues/10407#issuecomment-4418616596
    this.#internals.states.add(ElementCSSState);
    // Light DOM with render functions should have boundaries added to prevent external styling interference.
    // If rendering content requires applying external styles, manually `delete` the boundary.
    if (!mode && this.#renderList.length && !penetrable) this.#internals.states.add(BoundaryCSSState);

    this.#disconnectStore = observedStores?.map((store) => connect(store, this.#update));
    this.#render(this.#renderItem);
    this.#isMounted = true;
    this.#clearStyle = this.#prepareStyle();
    // Wait for all element styles to be applied, then execute the callback.
    // This ensures that the mounted and effect callbacks behave asynchronously just like other callbacks.
    // SSR does not execute side effects
    if (!isServer) addMicrotask(this.#initEffect);
  };

  /**
   * @private
   * @final
   * use `@mounted`
   */
  connectedCallback(): Unique {
    this.#schedule(this.#connectedCallback);
    return undefined as unknown as Unique;
  }

  /**
   * @private
   * @final
   * use `@unmounted`
   */
  disconnectedCallback(): Unique {
    if (this.isConnected) {
      this.#isAppendReason = true;
      return undefined as unknown as Unique;
    }
    noBlockingTaskList.delete(this.#connectedCallback);
    noBlockingTaskList.delete(this.#updateCallback);
    this.#isMounted = false;
    this.#disconnectStore?.forEach((disconnect) => disconnect());
    // Should the callback be executed asynchronously?
    this.#effectList = clearEffect(this.#effectList);
    this.#memoList = clearEffect(this.#memoList);
    this.#clearStyle?.();
    return undefined as unknown as Unique;
  }

  /**
   * @helper
   * Record side effect callback and value;
   * If the callback return value is a function, it will be executed upon unmount.
   * `oldDeps` is empty on the first execution.
   *
   * ```js
   * class App extends GemElement {
   *   mounted() {
   *     this.effect(callback, () => [this.attrName]);
   *   }
   * }
   * ```
   * */
  effect = <K = any[] | undefined>(callback: EffectCallback<K>, getDep?: K extends any[] ? () => K : undefined) => {
    const effectItem: EffectItem<K> = { callback, getDep, fixed: !this.#notInCons };
    // Execute side effects immediately when mounted, otherwise execute them after mount.
    if (this.#isMounted) runEffect(effectItem, getDep?.() as K);
    this.#effectList.push(effectItem);
  };

  /**
   * @helper
   * Execute callback before `render`;
   * Like `effect`, it accepts a dependency array parameter and uses it in the `constructor`.
   * `oldDeps` is empty on the first execution.
   *
   * ```js
   * class App extends GemElement {
   *   constructor() {
   *     super();
   *     this.memo(() => {
   *       this.a = exec(this.attrName);
   *     }), () => [this.attrName]);
   *   }
   * }
   * ```
   * */
  memo = <K = any[] | undefined>(callback: EffectCallback<K>, getDep?: K extends any[] ? () => K : undefined) => {
    this.#memoList.push({
      callback,
      getDep,
      fixed: !this.#notInCons,
    });
  };

  /**
   * @helper
   * async
   */
  update = () => this.#scheduleUpdate();
}

// Used to prevent the connectCallback method from being overridden, which could compromise GemElement functionality.
type Unique = typeof UpdateToken;
