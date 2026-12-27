import type { Path } from '../store';

type DevToolsHookPreload = {
  isFunction: (path: any) => boolean;
  readProp: (path: Path) => any;
  traverseDom: (callback: (element: Element) => void) => void;
};

declare global {
  interface Window {
    __GEM_DEVTOOLS__PRELOAD__: DevToolsHookPreload;
  }
}

// https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/devtools/inspectedWindow/eval#helpers
declare let $0: any;

export function preload() {
  window.__GEM_DEVTOOLS__PRELOAD__ = {
    // Supports state/store functions
    isFunction(value) {
      return value instanceof Function && Object.getOwnPropertyNames(value).join() === 'length,name';
    },
    // [["shadowRoot", ""], "querySelector", "[ref=child-ref]"]
    // Only the constructor function will be treated as an object.
    readProp(path) {
      return path.reduce((p, k, index) => {
        const c = typeof k === 'string' && (k.startsWith('gem@') || k.startsWith('Symbol.')) ? Symbol.for(k) : k;
        if (typeof p === 'function' && path[index - 1] !== 'constructor') {
          if (Array.isArray(c)) {
            return p(...c);
          } else {
            return p(c);
          }
        } else {
          if (Array.isArray(c)) {
            return c.reduce((pp, cc) => pp || (cc === '' ? p : p[cc]), undefined);
          } else {
            const value = p[c];
            return window.__GEM_DEVTOOLS__PRELOAD__.isFunction(value) && c !== 'constructor' ? value.bind(p) : value;
          }
        }
      }, $0);
    },
    traverseDom(callback) {
      // Iterate alongside dom-stat
      const temp: Element[] = [document.documentElement];
      while (temp.length) {
        const element = temp.pop()!;
        callback(element);
        if (element.shadowRoot?.firstElementChild) temp.push(element.shadowRoot.firstElementChild);
        if (element.firstElementChild) temp.push(element.firstElementChild);
        if (element.nextElementSibling) temp.push(element.nextElementSibling);
      }
    },
  };
}
