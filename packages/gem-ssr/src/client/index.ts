import type { GemElement } from '@mantou/gem';
import type { TemplateResult } from '@mantou/gem/lib/lit-html';
import { ssrHooks } from '@mantou/gem/lib/server';

import { SSR_CSS_STATES, SSR_SERVER, STORES_SCRIPT_ID } from '../constants';
import { SSR_STATE, ssrContext } from '../decorators';
import { deferConnect, hydrateContainer } from './hydration';
import { observeLazyRoot } from './lazy';

import './devtools';

export type { SSRDevToolsHook } from './devtools';
export type { HydrationMismatch } from './hydration';
export { defineLazy, type LazyOptions } from './lazy';
export { GemServerElement, setServerElementLoader } from './server-element';

// Elements with restored state awaiting removal
const restoredList: GemElement[] = [];

function clearRestored() {
  for (const ele of restoredList.splice(0)) ssrContext.restoredElements.delete(ele);
}

function restoreState(ele: GemElement) {
  const value = ele.getAttribute(SSR_STATE);
  if (value === null) return;
  ele.removeAttribute(SSR_STATE);
  const { stateList } = ele.internals;
  JSON.parse(value).forEach((state: object, index: number) => Object.assign(stateList[index], state));
  // The first side effects are executed in a microtask after rendering, and then all are removed together.
  if (!restoredList.length) setTimeout(clearRestored);
  restoredList.push(ele);
  ssrContext.restoredElements.add(ele);
}

function restoreCSSStates(ele: GemElement) {
  const value = ele.getAttribute(SSR_CSS_STATES);
  if (value === null) return;
  ele.removeAttribute(SSR_CSS_STATES);
  for (const state of value.split(' ')) ele.internals.states.add(state);
}

ssrHooks.render = (value, container) => {
  // The hydrated ShadowRoot is created during HTML parsing and requires separate observation of client-created delayed view elements.
  observeLazyRoot(container);
  return hydrateContainer(value as TemplateResult, container);
};

// Delay mounting element restoration until mount time
ssrHooks.connect = (ele, connect) => {
  // Server-side content marking for delayed view element, upgraded to be rendered by the element itself
  ele.removeAttribute(SSR_SERVER);
  if (deferConnect(ele, connect)) return true;
  restoreState(ele);
  restoreCSSStates(ele);
  return false;
};

let stores: Record<string, object> | undefined;

// Use server values for store creation with key. Import prior to store creation.
ssrHooks.createStore = (key) => {
  if (!stores) {
    const script = document.getElementById(STORES_SCRIPT_ID);
    if (!script) return;
    stores = JSON.parse(script.textContent!) as Record<string, object>;
  }
  return stores[key];
};
