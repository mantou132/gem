import { attribute, boolattribute, emitter, globalemitter, numattribute, property, state } from '../lib/decorators';
import { ChildPart, type TemplateResult } from '../lib/lit-html';
import { GemElement, type Metadata, UpdateToken } from '../lib/reactive';
import type { Store } from '../lib/store';
import { camelToKebabCase } from '../lib/utils';
import { Logger } from './logger';

const logger = new Logger('HMR');

const nativeDefineElement =
  typeof window === 'undefined' || !window.customElements
    ? undefined
    : window.customElements.define.bind(window.customElements);

const cache = new Map<string, Element[]>();
function updateElement(name: string, fn: (ele: Element) => void) {
  if (!cache.has(name)) {
    const elements = [];
    const temp: Element[] = [document.documentElement];
    while (temp.length) {
      const element = temp.pop()!;
      if (element.tagName.toLowerCase() === name) elements.push(element);
      temp.push(...[...element.children, ...(element.shadowRoot?.children || [])].reverse());
    }
    cache.set(name, elements);
  }
  const elements = cache.get(name)!;
  if (elements.length === 0) {
    const ele = document.createElement(name);
    Element.prototype.remove.apply(ele);
    fn(ele);
  } else {
    elements.forEach(fn);
  }
  queueMicrotask(() => cache.delete(name));
}

function getMetadata(cons: any): Metadata {
  return (cons as any)[Symbol.metadata] || {};
}

function getHmrMethodKeys(obj: any) {
  return Object.getOwnPropertyNames(obj).filter((key) => key.startsWith('_hmr_'));
}

/** The connected store must be the same object. Otherwise, elements subscribe to the old store. */
function checkMetadataNeedReload({ mode, penetrable, noBlocking, observedStores }: Metadata, newMetadata: Metadata) {
  const isSameStores = (a: Store<any>[] = [], b: Store<any>[] = []) =>
    a.length === b.length && a.every((store, i) => store === b[i]);
  if (
    mode !== newMetadata.mode ||
    penetrable !== newMetadata.penetrable ||
    noBlocking !== newMetadata.noBlocking ||
    !isSameStores(observedStores, newMetadata.observedStores)
  ) {
    return true;
  }
}

/** Does not support removing instance fields, decorated function members, or constructors, as new instances always use the original class definition. */
function checkFieldsNeedReload({ instanceFields }: ReturnType<typeof getFields>) {
  return [instanceFields.other, instanceFields.ctor].some((diff) => diff?.add.length || diff?.remove.length);
}

function diffArr<T>(oldList: T[], newList: T[], fn: (i: T) => string = (e) => String(e)) {
  const getMap = (list: T[]) => new Map(list.map((e) => [fn(e), e]));
  const oldMap = getMap(oldList);
  const newMap = getMap(newList);
  const result = { remove: [] as T[], add: [] as T[], some: [] as T[], all: [] as T[] };
  getMap([...oldList, ...newList]).forEach((e, k) => {
    result.all.push(e);
    if (newMap.has(k) && oldMap.has(k)) {
      result.some.push(e);
    } else if (!newMap.has(k)) {
      result.remove.push(e);
    } else if (!oldMap.has(k)) {
      result.add.push(e);
    }
  });
  return result;
}

function diffRecord<T>(oldRecord: Partial<Record<string, T[]>>, newRecord: Partial<Record<string, T[]>>) {
  const oldKeys = Object.keys(oldRecord);
  const newKeys = Object.keys(newRecord);
  return diffArr(oldKeys, newKeys);
}

type HasFieldsRecordClass = { _defined_fields_?: [string, string, boolean, string?][] };
function getFields(existed: CustomElementConstructor, newClass: CustomElementConstructor) {
  const translate = (cls: HasFieldsRecordClass) => {
    const fieldList = (cls._defined_fields_ || []).map(([name, type, isStatic, shadow]) => ({
      name,
      type,
      isStatic,
      shadow,
    }));
    const fieldGroup = Object.groupBy(fieldList, ({ isStatic }) => (isStatic ? 'staticFields' : 'instanceFields'));
    const groupBy = (list: typeof fieldGroup.staticFields) => Object.groupBy(list || [], ({ type }) => type);
    return {
      staticFields: groupBy(fieldGroup.staticFields),
      instanceFields: groupBy(fieldGroup.instanceFields),
    };
  };
  const oldFields = translate(existed as unknown as HasFieldsRecordClass);
  const newFields = translate(newClass as unknown as HasFieldsRecordClass);
  const result = Object.fromEntries(
    Object.entries(oldFields).map(([classFieldType]: [keyof typeof oldFields, any]) => [
      classFieldType,
      Object.fromEntries(
        diffRecord(oldFields[classFieldType], newFields[classFieldType]).all.map((type) => [
          type,
          diffArr(oldFields[classFieldType][type] || [], newFields[classFieldType][type] || [], ({ name }) => name),
        ]),
      ),
    ]),
  );
  return result as Record<keyof typeof oldFields, (typeof result)[0]>;
}

const deleteProperty = Reflect.deleteProperty;
const getProperty = Reflect.get;
const getPrototypeOf = Reflect.getPrototypeOf;
const setProperty = (target: any, propertyKey: string | symbol, value: any) =>
  Reflect.defineProperty(target, propertyKey, {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  });
const safeProp = new Set(['part', 'slot', 'other']);
const descMap = {
  attribute,
  boolattribute,
  numattribute,
  property,
  state,
  emitter,
  globalemitter,
};

const attrTypes = new Set(['attribute', 'boolattribute', 'numattribute']);

/** The initial value of the added attribute should have been retrieved during construction, but new instances are still being constructed by the old class. Thus, it is now retrieved from the DOM on first access. */
function lazyInitAttribute(proto: any, prop: string) {
  const { get, set } = Object.getOwnPropertyDescriptor(proto, prop)!;
  const attr = camelToKebabCase(prop);
  Reflect.defineProperty(proto, prop, {
    configurable: true,
    set,
    get() {
      if (get!.call(this) === undefined) set!.call(this, this.getAttribute(attr));
      return get!.call(this);
    },
  });
}

/** New arrow function fields are not instantiated in old class constructors. A proxy is created for the instance (for static fields, for the class) on first access. */
function defineLazyFn(target: any, name: string, shadow: string) {
  Reflect.defineProperty(target, name, {
    configurable: true,
    get() {
      const fn = (...args: any[]) => this[shadow](...args);
      setProperty(this, name, fn);
      return fn;
    },
  });
}

/** The proxy for function members invokes only the shadow method and can be directly copied onto the old class. */
function updateFnMembers(oldTarget: any, newTarget: any, diffs: ReturnType<typeof getFields>['staticFields']) {
  const { method, fn } = diffs;
  method?.add.concat(method.some).forEach(({ name }) => {
    Reflect.defineProperty(oldTarget, name, Object.getOwnPropertyDescriptor(newTarget, name)!);
  });
  fn?.add.forEach(({ name, shadow }) => defineLazyFn(oldTarget, name, shadow!));
  [method?.remove, fn?.remove].forEach((list) => list?.forEach(({ name }) => deleteProperty(oldTarget, name)));
}

function setArrValue<T>(obj: any, field: string, val: T[] = []) {
  if (!Object.getOwnPropertyDescriptor(obj, field)) {
    setProperty(obj, field, val);
  } else {
    const old = obj[field] as T[];
    old.length = 0;
    old.push(...val);
  }
}

declare global {
  interface Window {
    _hmrClassRegistry: Map<string, any>;
    _hmrRegisterClass: (name: string) => (cls: HasFieldsRecordClass, ctx: ClassDecoratorContext) => any;
    _hmrKeep: <T>(key: string, fn: () => T) => T;
  }
}

if (typeof window !== 'undefined' && nativeDefineElement && !window._hmrClassRegistry) {
  window._hmrClassRegistry = new Map();

  // Reuses the module's top-level store when the module is reexecuted.
  const keptValues = new Map<string, any>();
  window._hmrKeep = (key, fn) => {
    if (!keptValues.has(key)) keptValues.set(key, fn());
    return keptValues.get(key);
  };

  // After module re-execution, the template string becomes a new object. If contents are identical, the old object is reused to facilitate DOM reuse.
  const canonicalStrings = new Map<string, TemplateStringsArray>();
  const stringsMap = new WeakMap<TemplateStringsArray, TemplateStringsArray>();
  const { _$getTemplate } = ChildPart.prototype;
  ChildPart.prototype._$getTemplate = function (result: TemplateResult) {
    let strings = stringsMap.get(result.strings);
    if (!strings) {
      const key = `${result.type}:${result.strings.join('\0')}`;
      strings = canonicalStrings.get(key) || result.strings;
      canonicalStrings.set(key, strings);
      stringsMap.set(result.strings, strings);
    }
    result.strings = strings;
    return _$getTemplate.call(this, result);
  };

  window._hmrRegisterClass =
    (name: string) =>
    (cls: HasFieldsRecordClass, { addInitializer }: ClassDecoratorContext) => {
      const existed = window._hmrClassRegistry.get(name);

      addInitializer(() => {
        if (!existed) {
          window._hmrClassRegistry.set(name, cls);
          return;
        }

        logger.info(`class <${name}> update,`, { existed, cls });

        let current: any[] = [existed, cls];
        while (current) {
          const [oldClass, newClass] = current;
          if (oldClass === newClass || current.some((e) => e === GemElement || e === Function.prototype)) break;
          if (current.some((e) => !e)) {
            location.reload();
            return;
          }

          // Fix `instanceof`
          setProperty(newClass, Symbol.hasInstance, function hasInstance(instance: any) {
            const isOldInstance = instance instanceof oldClass;
            if (isOldInstance) return true;
            setProperty(newClass, Symbol.hasInstance, undefined);
            const isNew = instance instanceof newClass;
            setProperty(newClass, Symbol.hasInstance, hasInstance);
            return isNew;
          });

          const oldMetadata = getMetadata(oldClass);
          const newMetadata = getMetadata(newClass);

          if (checkMetadataNeedReload(oldMetadata, newMetadata)) {
            location.reload();
            return;
          }

          const fields = getFields(oldClass, newClass);

          if (checkFieldsNeedReload(fields)) {
            location.reload();
            return;
          }

          Object.entries(fields.staticFields).forEach(([type, { remove, add }]) => {
            remove.forEach((prop) => {
              if (safeProp.has(type)) {
                deleteProperty(oldClass, prop.name);
              }
            });
            add.forEach((prop) => {
              if (safeProp.has(type)) {
                setProperty(oldClass, prop.name, getProperty(newClass, prop.name));
              }
            });
          });

          const instanceFieldsEntries = Object.entries(fields.instanceFields);
          // Before adding back deleted properties, clear the placeholder values first.
          instanceFieldsEntries.forEach(([type, { add }]) => {
            add.forEach((prop) => {
              if (type in descMap) {
                deleteProperty(oldClass.prototype, prop.name);
              }
            });
          });
          updateElement(name, (element) => {
            instanceFieldsEntries.forEach(([type, { add, remove }]) => {
              add.forEach((prop) => {
                if (type in descMap) {
                  (descMap as any)[type](undefined, {
                    name: prop.name,
                    metadata: oldMetadata,
                    addInitializer: (fn: () => void) => fn.apply(element),
                  } as ClassMemberDecoratorContext);
                }
              });
              remove.forEach((prop) => {
                if (type in descMap) {
                  setProperty(element, prop.name, undefined);
                }
              });
            });
          });
          instanceFieldsEntries.forEach(([type, { add }]) => {
            if (attrTypes.has(type)) add.forEach((prop) => lazyInitAttribute(oldClass.prototype, prop.name));
          });
          updateFnMembers(oldClass, newClass, fields.staticFields);
          updateFnMembers(oldClass.prototype, newClass.prototype, fields.instanceFields);
          // Add placeholders for removed properties on the proto.
          instanceFieldsEntries.forEach(([type, { remove }]) => {
            remove.forEach((prop) => {
              if (type in descMap) {
                // Attribute mapping for prop has not been removed
                setProperty(oldClass.prototype, prop.name, undefined);
              }
            });
          });

          setArrValue(oldMetadata, 'definedParts', newMetadata.definedParts);
          setArrValue(oldMetadata, 'definedSlots', newMetadata.definedSlots);
          setArrValue(oldMetadata, 'observedProperties', newMetadata.observedProperties);
          setArrValue(oldMetadata, 'observedAttributes', newMetadata.observedAttributes);
          setArrValue(oldMetadata, 'definedEvents', newMetadata.definedEvents);
          setArrValue(oldMetadata, 'definedCSSStates', newMetadata.definedCSSStates);
          setArrValue(oldMetadata, 'adoptedStyleSheets', newMetadata.adoptedStyleSheets);
          setArrValue(oldClass, '_defined_fields_', newClass._defined_fields_);

          // Replace all instances, so that all methods reference variables from the new module.
          [
            [oldClass, newClass],
            [oldClass.prototype, newClass.prototype],
          ].forEach(([existedObj, newObj]) => {
            getHmrMethodKeys(newObj).forEach((key) => (existedObj[key] = newObj[key]));
          });

          current = [getPrototypeOf(oldClass), getPrototypeOf(newClass)];
        }
      });

      if (!existed) return;

      // The new class is not registered; the old class is used during construction, e.g. `new MyElement()`
      const proxy: any = new Proxy(cls, {
        construct: (_, args, newTarget) => Reflect.construct(existed, args, newTarget === proxy ? existed : newTarget),
      });
      return proxy;
    };

  window.customElements.define = (name: string, cls: CustomElementConstructor) => {
    const existed = customElements.get(name);

    if (!existed) {
      nativeDefineElement(name, cls);
      return;
    }

    // Waiting for class update
    queueMicrotask(() => {
      logger.info(`<${name}> update,`, { cls });

      updateElement(name, (element) => {
        // Triggers style update, supports Light DOM. Does not move elements to avoid losing focus and scroll position
        if (element.isConnected) {
          (element as GemElement).disconnectedCallback();
          (element as GemElement).connectedCallback();
        }
        // Re-render
        (element as any)[UpdateToken]?.();
      });
    });
  };
}
