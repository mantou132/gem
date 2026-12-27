// Browser environment used for client testing. Server-side rendering executes in a worker, see `ssr.ts`.
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('', { url: 'http://localhost/' });

window.document.adoptedStyleSheets = [];
// JSDOM is not supported. Declarative ShadowDOM is not required for testing.
window.HTMLTemplateElement.prototype.setHTMLUnsafe ??= function (this: HTMLTemplateElement, html: string) {
  this.innerHTML = html;
};

// Node internally also uses a global `Event`, which cannot be replaced. Thus, it is converted to a jsdom event during dispatch.
const { EventTarget, Event, CustomEvent, HTMLElement } = window;
const { dispatchEvent } = EventTarget.prototype;
EventTarget.prototype.dispatchEvent = function (this: EventTarget, event: Event) {
  if (event instanceof Event) return dispatchEvent.call(this, event);
  const { type, bubbles, cancelable, composed, detail } = event as CustomEvent;
  return dispatchEvent.call(this, new CustomEvent(type, { bubbles, cancelable, composed, detail }));
};

const { attachInternals } = HTMLElement.prototype;
HTMLElement.prototype.attachInternals = function (this: HTMLElement) {
  const internals = attachInternals.apply(this);
  Object.defineProperties(internals, {
    states: { value: new Set() },
    ariaDisabled: { value: undefined, writable: true },
  });
  return internals;
};

for (const key of [
  'document',
  'customElements',
  'history',
  'location',
  'addEventListener',
  'removeEventListener',
  'ShadowRoot',
  'CSSStyleSheet',
  'HTMLElement',
  'Element',
  'Text',
  'Comment',
  'Node',
  'NodeFilter',
  'SVGElement',
  'Document',
  'MutationObserver',
] as const) {
  Object.assign(globalThis, {
    [key]: typeof window[key] === 'function' && /^[a-z]/.test(key) ? window[key].bind(window) : window[key],
  });
}
Object.assign(globalThis, {
  window: globalThis,
  requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now())),
});
