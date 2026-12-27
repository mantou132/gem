// biome-ignore-all lint/plugin/no_this_effect: Define a decorator

import type { TemplateResult } from './lit-html';
import type { Metadata, Sheet } from './reactive';
import { _createTemplate, _RenderErrorEvent, _renderRoot, GemElement, UpdateToken } from './reactive';
import type { Store } from './store';
import { camelToKebabCase, GemError, PropProxyMap } from './utils';

type GemElementPrototype = GemElement & { '': never };
type StaticField = Exclude<keyof Metadata, keyof ShadowRootInit | 'aria' | 'noBlocking' | 'penetrable' | 'attrProps'>;

const { deleteProperty, getOwnPropertyDescriptor, defineProperty } = Reflect;
const { getPrototypeOf, assign, hasOwn } = Object;
const gemElementProxyMap = new PropProxyMap<GemElement>();

function pushStaticField(context: ClassFieldDecoratorContext | ClassDecoratorContext, field: StaticField, member: any) {
  const metadata = context.metadata as Metadata;
  if (!getOwnPropertyDescriptor(metadata, field)) {
    // Inherit from base class
    defineProperty(metadata, field, {
      value: metadata[field]?.filter((e) => e !== member) || [],
    });
  }

  metadata[field]!.push(member);
}

function clearField<T extends GemElement>(instance: T, prop: string) {
  // hmr supports properties that do not exist
  const { value } = getOwnPropertyDescriptor(instance, prop) || {};
  deleteProperty(instance, prop);
  (instance as any)[prop] = value;
}

/**
 * Define reactive members: define getters (skip if defined in base class), remove corresponding fields from instance.
 * Store `field` in metadata for external retrieval
 */
function defineMember(
  context: ClassFieldDecoratorContext,
  field: StaticField,
  name: string,
  define: (target: GemElementPrototype, prop: string) => void,
) {
  const prop = context.name as string;
  pushStaticField(context, field, name);
  context.addInitializer(function (this: GemElement) {
    const target = getDecoratorTarget(this, context);
    if (!hasOwn(target, prop)) define(target, prop);
    clearField(this, prop);
  });
}

// hack modify attribute behavior. If observed, use `setter`
// Does not work in DevTools https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts#dom_access
// Use Gem DevTools to inject a script that listens for attribute changes.
const { setAttribute, toggleAttribute, removeAttribute } = Element.prototype;
const getObservedPropName = (i: GemElement, n: string) =>
  ((i.constructor as any)[Symbol.metadata] as Metadata | undefined)?.attrProps?.[n];
GemElement.prototype.setAttribute = function (n: string, v: string) {
  const prop = getObservedPropName(this, n);
  if (!prop) return setAttribute.call(this, n, v);
  (this as any)[prop] = v;
};
GemElement.prototype.removeAttribute = function (n: string) {
  const prop = getObservedPropName(this, n);
  if (!prop) return removeAttribute.call(this, n);
  (this as any)[prop] = null;
};
GemElement.prototype.toggleAttribute = function (n: string, force?: boolean) {
  const prop = getObservedPropName(this, n);
  if (!prop) return toggleAttribute.call(this, n, force);
  return ((this as any)[prop] = force ?? !this.hasAttribute(n));
};

function emptyFunction() {
  // An empty function for placeholder purposes
}

type DefinePropOptions = {
  attr?: string;
  attrType?: (v?: any) => any;
  event?: string;
  eventOptions?: Omit<CustomEventInit<unknown>, 'detail'>;
};
const isEventHandleSymbol = Symbol('event handle');
function defineProp(
  target: GemElementPrototype,
  prop: string,
  { attr, attrType, event, eventOptions }: DefinePropOptions = {},
) {
  defineProperty(target, prop, {
    configurable: true,
    get() {
      const value = gemElementProxyMap.get(this)[prop];
      if (event && !value) {
        this[prop] = emptyFunction;
        return this[prop];
      }
      return value;
    },
    set(v) {
      const that = this as GemElement;
      const proxy = gemElementProxyMap.get(that);
      if (attr) {
        v = attrType === Boolean && v === '' ? true : attrType!(v || '');
        if (!v) {
          removeAttribute.call(this, attr);
        } else {
          setAttribute.call(this, attr, attrType === Boolean ? '' : v);
        }
      }
      if (v === proxy[prop]) return;
      if (event) {
        proxy[prop] = v?.[isEventHandleSymbol]
          ? v
          : async (detail: any, options: any) => {
              // If events are triggered synchronously, the ancestor element might not be mounted yet, making it impossible to update state.
              // https://github.com/mantou132/gem/issues/203
              await Promise.resolve();
              const evt = new CustomEvent(event, { ...options, ...eventOptions, detail });
              that.dispatchEvent(evt);
              await v(detail, options);
            };
        (proxy[prop] as any)[isEventHandleSymbol] = true;
        // The emitter does not trigger element updates.
      } else {
        proxy[prop] = v;
        this[UpdateToken]();
      }
    },
  });
}

// https://github.com/tc39/proposal-decorators/issues/517
const targetCache = new WeakMap<DecoratorMetadataObject, GemElementPrototype>();
function getDecoratorTarget(element: GemElement, { metadata }: ClassMemberDecoratorContext) {
  const target = targetCache.get(metadata);
  if (target) return target;
  let result = element as GemElementPrototype;
  do {
    result = getPrototypeOf(result);
  } while (result.constructor[Symbol.metadata] !== metadata);
  targetCache.set(metadata, result);
  return result;
}

type AttrType = BooleanConstructor | NumberConstructor | StringConstructor;
function decoratorAttr<T extends GemElement>(context: ClassFieldDecoratorContext<T>, attrType: AttrType) {
  const prop = context.name as string;
  const attr = camelToKebabCase(prop);
  const metadata = context.metadata as Metadata;
  // Records the observed attribute for use with hack setAttribute, inheriting the prototype chain from the base class.
  if (!hasOwn(metadata, 'attrProps')) metadata.attrProps = Object.create(metadata.attrProps || null);
  metadata.attrProps![attr] = prop;
  // `observedAttributes` has no effect of observing.
  defineMember(context, 'observedAttributes', attr, (target) => defineProp(target, prop, { attr, attrType }));
  // Preserve instance properties assigned before the element was defined.
  return function (this: any, initValue: any) {
    return this.getAttribute(attr) ?? initValue;
  };
}

/**
 * Define a reactive attribute with an empty string as its default. CamelCase fields map to kebab-case attributes. Do not override the declaration.
 *
 * @example
 * ```ts
 * class App extends GemElement {
 *   @​attribute attr: string;
 * }
 * ```
 */
export function attribute<T extends GemElement>(_: undefined, context: ClassFieldDecoratorContext<T, string>) {
  return decoratorAttr(context, String);
}
export function boolattribute<T extends GemElement>(_: undefined, context: ClassFieldDecoratorContext<T, boolean>) {
  return decoratorAttr(context, Boolean);
}
export function numattribute<T extends GemElement>(_: undefined, context: ClassFieldDecoratorContext<T, number>) {
  return decoratorAttr(context, Number);
}

/**
 * Define a reactive property. Note that the value may be `undefined`. Do not override the definition
 *
 * @example
 * ```ts
 * class App extends GemElement {
 *   @​property prop: Data | undefined;
 * }
 * ```
 */
export function property<T extends GemElement>(_: undefined, context: ClassFieldDecoratorContext<T>) {
  const prop = context.name as string;
  defineMember(context, 'observedProperties', prop, defineProp);
  // Preserve instance properties assigned before the element was defined.
  return function (this: any, initValue: any) {
    return this[prop] ?? initValue;
  };
}

/**
 * Depends on `GemElement.memo`
 *
 * @example
 * ```ts
 * class App extends GemElement {
 *   @​memo(() => [])
 *   get data() {
 *     return 1;
 *   }
 * }
 * ```
 */
export function memo<T extends GemElement, V = any, K = any[] | undefined>(
  getDep?: K extends readonly any[] ? (instance: T) => K : undefined,
) {
  return (
    _: any,
    context: ClassGetterDecoratorContext<T, V> | ClassFieldDecoratorContext<T> | ClassMethodDecoratorContext<T>,
  ) => {
    const { addInitializer, name, access, kind } = context;
    addInitializer(function (this: T) {
      const dep = getDep && (() => getDep(this) as any);
      if (kind === 'getter') {
        // Cannot set private fields https://github.com/tc39/proposal-decorators/issues/509
        if (context.private) throw new GemError('not support');
        const target = getDecoratorTarget(this, context as any);
        // Is it a bug in the existing builder tool that `access.get.bind(this)` cannot be used directly?
        const getter = getOwnPropertyDescriptor(target, name)!.get!.bind(this);
        this.memo(() => {
          defineProperty(this, name, {
            configurable: true,
            value: getter(),
          });
        }, dep);
      } else {
        this.memo((access.get.call(this, this) as any).bind(this), dep);
      }
    });
  };
}

/**
 * - Depends on `GemElement.effect`
 * - Method execution occurs before the field.
 * - If oldValue is absent, it's the first execution.
 *
 * @example
 * ```ts
 * class App extends GemElement {
 *   @​effect(() => [])
 *   #fetchData(newValue, oldValue) {
 *     console.log('fetch')
 *   }
 * }
 * ```
 */
export function effect<T extends GemElement, V extends (depValues: K, oldDepValues?: K) => any, K = any[] | undefined>(
  getDep?: K extends readonly any[] ? (instance: T) => K : undefined,
) {
  return (_: any, { addInitializer, access }: ClassFieldDecoratorContext<T, V> | ClassMethodDecoratorContext<T, V>) => {
    addInitializer(function (this: T) {
      this.effect(access.get.call(this, this).bind(this) as any, getDep && (() => getDep(this) as any));
    });
  };
}

export function unmounted<T extends GemElement, V extends () => any>() {
  return (_: any, { addInitializer, access }: ClassFieldDecoratorContext<T, V> | ClassMethodDecoratorContext<T, V>) => {
    addInitializer(function (this: T) {
      this.effect(
        () => access.get.call(this, this).bind(this) as any,
        () => [],
      );
    });
  };
}

/**`@memo` alias, `this.memo` should no longer be used inside callbacks */
export function willMount() {
  return memo(() => []);
}

/**`@effect` alias: `this.effect` should no longer be used within callbacks. */
export function mounted() {
  return effect(() => []);
}

export function template<T extends GemElement, V extends () => TemplateResult | null | undefined>(
  /** Skip the entire update, including `memo`, when every `template` returns `false`. */
  condition?: (instance: T) => boolean,
) {
  return (_: any, { addInitializer, access }: ClassFieldDecoratorContext<T, V> | ClassMethodDecoratorContext<T, V>) => {
    addInitializer(function (this: T) {
      _createTemplate(this, {
        render: access.get.call(this, this).bind(this),
        condition: condition && (() => condition(this) as any),
      });
    });
  };
}

export function fallback<T extends GemElement, V extends (err: any) => TemplateResult | null | undefined>() {
  return (_: any, { addInitializer, access }: ClassFieldDecoratorContext<T, V> | ClassMethodDecoratorContext<T, V>) => {
    addInitializer(function (this: T) {
      this.addEventListener(_RenderErrorEvent, (evt: CustomEvent) => {
        evt.preventDefault();
        _renderRoot(access.get.call(this, this).apply(this, [evt.detail]), this.internals.shadowRoot || this);
      });
    });
  };
}

function defineCSSState(target: GemElementPrototype, prop: string, stateStr: string) {
  defineProperty(target, prop, {
    configurable: true,
    get() {
      const that = this as GemElement;
      const { states } = that.internals;
      return states?.has(stateStr);
    },
    set(v: boolean) {
      const that = this as GemElement;
      const { states } = that.internals;
      if (v) {
        states?.add(stateStr);
      } else {
        states?.delete(stateStr);
      }
    },
  });
}

/**
 * Define an element state[internal](https://html.spec.whatwg.org/multipage/custom-elements.html#elementinternals)
 * Similar to `:checked`, used for custom CSS pseudo-classes (`:state(xxx)`), with the default value being the field name.
 * Reassign conversion of CSS pseudo-classes
 * May also be used for IDE recognition in the future.
 *
 * @example
 * ```ts
 * class App extends GemElement {
 *   @​state state: boolean;
 * }
 * ```
 */
export function state<T extends GemElement>(_: undefined, context: ClassFieldDecoratorContext<T, boolean>) {
  const stateStr = camelToKebabCase(context.name as string);
  defineMember(context, 'definedCSSStates', stateStr, (target, prop) => defineCSSState(target, prop, stateStr));
}

function defineStaticField(
  context: ClassFieldDecoratorContext<any, string>,
  target: any,
  field: StaticField,
  value: string,
) {
  const prop = context.name as string;
  const attr = camelToKebabCase(prop);
  if (context.static) {
    pushStaticField(context, field, attr);
  } else {
    const proto = getPrototypeOf(target);
    if (!proto[prop]) {
      proto[prop] = attr;
      pushStaticField(context, field, attr);
    }
  }
  return value || attr;
}

/**
 * Define an internal slot with a default value equal to the field name. Do not use the global attribute `slot`.
 *
 * @example
 * ```ts
 * class App extends GemElement {
 *   @​slot slot: string;
 *   @​slot static slot: string;
 * }
 * ```
 */
export function slot(_: undefined, context: ClassFieldDecoratorContext<any, string>) {
  return function (this: any, value: string) {
    return defineStaticField(context, this, 'definedSlots', value);
  };
}

/**
 * Define an internal part with the field name as default. Global attribute `part` is not allowed.
 *
 * @example
 * ```ts
 * class App extends GemElement {
 *   @​part part: string;
 *   @​part static part: string;
 * }
 * ```
 */
export function part(_: undefined, context: ClassFieldDecoratorContext<any, string>) {
  return function (this: any, value: string) {
    return defineStaticField(context, this, 'definedParts', value);
  };
}

type EmitterHandler<T> = (evt: CustomEvent<T>) => void;
type EmitterListener<T> = EmitterHandler<T> | (AddEventListenerOptions & { handleEvent: EmitterHandler<T> });

/**
 * The type parameter `_Listener` is used to provide the type signature of event handler functions for the TS plugin.
 */
export type Emitter<T = any> = <_Listener = EmitterListener<T>>(
  detail?: T,
  options?: Omit<CustomEventInit<unknown>, 'detail'>,
) => Promise<void> | void;

/**
 * Define an event emitter similar to `HTMLElement.click`
 * A custom event in a "spaghetti-style" format matching the field name will be dispatched in a microtask.
 * Avoid synchronous trigger when ancestor elements are not yet mounted (https://github.com/mantou132/gem/issues/203)
 *
 * @example
 * ```ts
 * class App extends GemElement {
 *   @​emitter load: Function;
 * }
 * ```
 */
export function emitter<T extends GemElement>(_: undefined, context: ClassFieldDecoratorContext<T, Emitter>) {
  defineEmitter(context);
}
export function globalemitter<T extends GemElement>(_: undefined, context: ClassFieldDecoratorContext<T, Emitter>) {
  defineEmitter(context, { bubbles: true, composed: true });
}
function defineEmitter(context: ClassFieldDecoratorContext, eventOptions?: Omit<CustomEventInit<unknown>, 'detail'>) {
  const event = camelToKebabCase(context.name as string);
  defineMember(context, 'definedEvents', event, (target, prop) => defineProp(target, prop, { event, eventOptions }));
}

/**
 * Assign a constructed stylesheet with higher priority for those that come first (since decorators closer to the front are executed earlier).
 *
 * @example
 * ```ts
 * ​@​adoptedStyle(stylesheet)
 * class App extends GemElement {}
 * ```
 */
export function adoptedStyle(sheet: Sheet<unknown>) {
  return (_: unknown, context: ClassDecoratorContext) => {
    pushStaticField(context, 'adoptedStyleSheets', sheet);
  };
}

/**
 * Link a store. Update the element when the store is updated.
 *
 * @example
 * ```ts
 * ​@​connectStore(store)
 * class App extends GemElement {}
 * ```
 */
export function connectStore(store: Store<any>) {
  return (_: unknown, context: ClassDecoratorContext) => {
    pushStaticField(context, 'observedStores', store);
  };
}

export function shadow({ mode = 'open', serializable = true, ...rest }: Partial<ShadowRootInit> = {}) {
  return (_: any, context: ClassDecoratorContext) => {
    const metadata = context.metadata as Metadata;
    assign(metadata, { mode, serializable, ...rest });
  };
}

export function light({ penetrable }: Pick<Metadata, 'penetrable'>) {
  return (_: any, context: ClassDecoratorContext) => {
    const metadata = context.metadata as Metadata;
    metadata.penetrable = penetrable;
  };
}

/**
 * Mark elements as interruptible async rendering
 * For example: https://examples.gemjs.org/async
 */
export function async() {
  return (_: any, context: ClassDecoratorContext) => {
    const metadata = context.metadata as Metadata;
    metadata.noBlocking = true;
  };
}

/**
 * Define the accessibility properties of an element
 */
export function aria(info: Metadata['aria']) {
  return (_: any, context: ClassDecoratorContext) => {
    const metadata = context.metadata as Metadata;
    metadata.aria = { ...metadata.aria, ...info };
  };
}

/**
 * Define custom elements
 *
 * @example
 * ```ts
 * ​@​customElement('my-element')
 * class App extends GemElement {}
 * ```
 */
export function customElement(name: string) {
  return (cls: new (...args: any) => any, { addInitializer }: ClassDecoratorContext) => {
    addInitializer(() => {
      customElements.define(name, cls);
    });
  };
}
