import type { GemElement, Metadata, SheetToken } from '@mantou/gem';

import type { PanelStore } from '../store';

declare let $0: any;

// Do not use variables from outside the scope.
export const getSelectedGem = (data: PanelStore): PanelStore | string => {
  // https://github.com/bramus/scroll-driven-animations-debugger-extension/issues/19
  if (!$0) return `Not Gem: $0 is ${$0}`;
  const { __GEM_DEVTOOLS__HOOK__ } = window;
  if (__GEM_DEVTOOLS__HOOK__) {
    // Multiple GemElement support is not supported; __GEM_DEVTOOLS__HOOK__ records only the first one.
    const { GemElement } = __GEM_DEVTOOLS__HOOK__;
    if (!GemElement || !($0 instanceof GemElement)) return 'Not Gem: gem hook';
  } else {
    // No strict verification that it is a GemElement
    if (!(($0 as any) instanceof HTMLElement)) return 'Not Gem: not HTMLElement';
  }

  const tagClass = $0.constructor as typeof GemElement;
  // Partial supports V1
  const metadata = (Reflect.get(tagClass, Symbol.for('Symbol.metadata')) || tagClass) as Metadata;

  const inspectable = (value: any) => {
    const type = typeof value;
    return (type === 'object' && value) || type === 'function';
  };

  const funcToString = (func: () => void) => {
    // bound method
    if (func.toString() === 'function () { [native code] }') {
      return `function ${func.name} {...}`;
    } else {
      return func.toString().replace(/{.*}/s, '{...}');
    }
  };

  const objToString = (arg: any) => {
    if (arg === null) return 'null';
    switch (typeof arg) {
      // biome-ignore lint/suspicious/noFallthroughSwitchClause: fallback to object
      case 'function':
        if (window.__GEM_DEVTOOLS__PRELOAD__.isFunction(arg)) return funcToString(arg);
      case 'object':
        return '{...}';
      case 'string':
        return `"${String(arg)}"`;
      default:
        return String(arg);
    }
  };

  const objectToString = (arg: any) => {
    if (arg === null) return 'null';
    switch (typeof arg) {
      // biome-ignore lint/suspicious/noFallthroughSwitchClause: fallback to object
      case 'function':
        if (window.__GEM_DEVTOOLS__PRELOAD__.isFunction(arg)) return funcToString(arg);
      case 'object': {
        if (arg instanceof Element) {
          const tag = arg.tagName.toLowerCase();
          return `<${tag}${[...arg.attributes].map((e) => ` ${e.name}="${e.value}"`).join('')}>...</${tag}>`;
        } else if (arg instanceof Node) {
          return `${arg.nodeName} ${arg.nodeValue}`;
        } else if (window.CSSStyleSheet && arg instanceof CSSStyleSheet) {
          return arg.cssRules
            ? Array.from(arg.cssRules)
                .map((rule) => rule.cssText)
                .join('\n')
            : '';
        } else if (Array.isArray(arg)) {
          return `[${arg.map(objToString)}]`;
        } else if (arg instanceof ArrayBuffer) {
          return `ArrayBuffer[${new Uint8Array(arg).slice(0, 5).join()}${arg.byteLength > 5 ? ',...' : ''}]`;
        } else if (arg instanceof Object.getPrototypeOf(Uint8Array.prototype).constructor) {
          return `${arg.constructor.name}[${arg.slice(0, 5).join()}${arg.length > 5 ? ',...' : ''}]`;
        } else if (arg instanceof WeakMap || arg instanceof WeakSet) {
          return `${arg.constructor.name} {...}`;
        } else if (arg instanceof Map || arg instanceof Set) {
          const body = [...arg].reduce((p, key, index) => {
            const kv = Array.isArray(key) ? [key[0], objToString(key[1])] : [key];
            return (p += `${index ? ',' : ''} ${kv.join(' -> ')}`);
          }, '');
          return `${arg.constructor.name} {${body} }`;
        }

        const body = Object.keys(arg).reduce((p, key, index) => {
          return (p += `${index ? ',' : ''} ${key}: ${objToString(arg[key])}`);
        }, '');
        return `{${body} }`;
      }
      default:
        return String(arg);
    }
  };

  const getProps = (obj: any, set = new Set<string>()) => {
    Object.getOwnPropertyNames(obj).forEach((key) => {
      if (
        key !== 'constructor' &&
        !key.startsWith('_hmr_') &&
        !key.startsWith('_private_') &&
        !key.startsWith('_$lit')
      ) {
        set.add(key);
      }
    });
    const proto = Object.getPrototypeOf(obj);
    if (proto !== HTMLElement.prototype) getProps(proto, set);
    return set;
  };

  const kebabToCamelCase = (str: string) => str.replace(/-(.)/g, (_substr, $1: string) => $1.toUpperCase());
  const attrs: Set<string> = $0.attributes ? new Set([...$0.attributes].map((attr) => attr.nodeName)) : new Set();
  const elementMethod = new Set([
    'connectedCallback',
    'adoptedCallback',
    'disconnectedCallback',
    'setAttribute',
    'removeAttribute',
    'toggleAttribute',
  ]);
  const lifecycleMethod = new Set(['willMount', 'render', 'mounted', 'shouldUpdate', 'updated', 'unmounted']);
  const buildInMethod = new Set(['update', 'effect', 'memo']);
  const buildInProperty = new Set(['internals']);
  const buildInCSSState = new Set(['gem-style-boundary']);
  const memberSet = getProps($0);
  metadata.observedAttributes?.forEach((attr) => {
    const prop = kebabToCamelCase(attr);
    const value = $0[prop];
    memberSet.delete(prop);
    attrs.delete(attr);
    data.observedAttributes.push({
      name: attr,
      value: String(value),
      type: typeof value,
    });
  });
  // Existing unobserved attribute
  attrs.forEach((attr) => {
    const value = $0.getAttribute(attr)!;
    data.attributes.push({
      name: attr,
      value: value,
      type: 'string',
    });
  });
  metadata.observedProperties?.forEach((prop) => {
    memberSet.delete(prop);
    const value = $0[prop];
    const type = value === null ? 'null' : typeof value;
    data.observedProperties.push({
      name: prop,
      value: objectToString(value),
      type,
      path: inspectable(value) ? [prop] : undefined,
    });
  });
  metadata.definedEvents?.forEach((event) => {
    const prop = kebabToCamelCase(event);
    memberSet.delete(prop);
    data.emitters.push({
      name: event,
      value: objectToString($0[prop]),
      type: 'function',
      path: [prop],
    });
  });
  metadata.adoptedStyleSheets?.forEach((sheet, index) => {
    data.adoptedStyles.push({
      name: `StyleSheet${index + 1}`,
      value: objectToString(sheet[Object.getOwnPropertySymbols(sheet)[0] as typeof SheetToken].getStyle($0)),
      type: 'object',
      path: ['constructor', 'Symbol.metadata', 'adoptedStyleSheets', String(index)],
    });
  });
  metadata.observedStores?.forEach((store, index) => {
    data.observedStores.push({
      name: `Store${index + 1}`,
      value: objectToString(store),
      type: 'object',
      path: ['constructor', 'Symbol.metadata', 'observedStores', String(index)],
    });
  });
  metadata.definedSlots?.forEach((slot) => {
    const isUnnamed = slot === 'unnamed';
    const prop = kebabToCamelCase(slot);
    if (!$0.constructor[prop]) {
      memberSet.delete(prop);
    }
    const selector = `[slot=${slot}]`;
    let element = isUnnamed ? $0.firstChild : $0.querySelector(selector);
    if (element instanceof HTMLSlotElement) {
      // Supports only inspecting the first allocated element.
      element = element.assignedElements()[0] || element;
    }
    const isNode = element && !(element instanceof Element);
    data.slots.push({
      name: slot,
      value: objectToString(element),
      type: element ? 'element' : 'null',
      path: isNode ? ['firstChild'] : element ? ['querySelector', selector] : undefined,
    });
  });
  metadata.definedParts?.forEach((part) => {
    const prop = kebabToCamelCase(part);
    if (!$0.constructor[prop]) {
      memberSet.delete(prop);
    }
    const selector = `[part~=${part}],[exportparts*=${part}]`;
    data.parts.push({
      name: part,
      value: objectToString(($0.shadowRoot || $0).querySelector(selector)),
      type: 'element',
      path: [['shadowRoot', ''], 'querySelector', selector],
    });
  });
  metadata.definedCSSStates?.forEach((state) => {
    const prop = kebabToCamelCase(state);
    memberSet.delete(prop);
    data.cssStates.push({
      name: state,
      value: $0[prop],
      type: 'boolean',
      buildIn: buildInCSSState.has(state) ? 1 : 0,
    });
  });
  $0.internals?.stateList?.forEach((state: any) => {
    data.stateList.push(
      Object.keys(state).map((k) => {
        const value = state[k];
        return {
          name: k,
          value: objectToString(value),
          type: typeof value,
        };
      }),
    );
  });
  memberSet.forEach((key) => {
    memberSet.delete(key);
    // GemElement does not allow overriding built-in lifecycle methods, so this is not considered.
    if (elementMethod.has(key)) return;
    if (lifecycleMethod.has(key)) {
      data.lifecycleMethod.push({
        name: key,
        value: objectToString($0[key]),
        type: 'function',
        path: [key],
      });
      return;
    }
    if (typeof $0[key] === 'function') {
      data.method.push({
        name: key,
        value: objectToString($0[key]),
        type: 'function',
        path: [key],
        buildIn: buildInMethod.has(key) ? 1 : 0,
      });
      return;
    }
    data.properties.push({
      name: key,
      value: objectToString($0[key]),
      type: typeof $0[key],
      path: [key],
      buildIn: buildInProperty.has(key) ? 1 : 0,
    });
  });

  const buildInStaticMember = new Set(['length', 'name', 'prototype']);
  const getStaticMember = (cls: any, set = new Set<string>()) => {
    Object.getOwnPropertyNames(cls).forEach((key) => {
      if (
        !buildInStaticMember.has(key) &&
        !metadata.definedParts?.includes(cls[key]) &&
        !metadata.definedSlots?.includes(cls[key])
      ) {
        set.add(key);
      }
    });
    const proto = Object.getPrototypeOf(cls);
    if (proto !== HTMLElement) getStaticMember(proto, set);
    return set;
  };
  const staticMember = getStaticMember(tagClass);
  staticMember.forEach((key) => {
    const value = $0.constructor[key];
    data.staticMember.push({
      name: key,
      type: typeof value,
      value: objectToString(value),
      path: inspectable(value) ? ['constructor', key] : undefined,
      buildIn: 0,
    });
  });
  // `Class` self
  data.staticMember.push({
    name: 'constructor',
    type: 'function',
    value: objectToString(tagClass),
    path: ['constructor'],
  });
  data.gemVersion = __GEM_DEVTOOLS__HOOK__?.version ? `v${__GEM_DEVTOOLS__HOOK__.version}` : '';
  return data;
};
