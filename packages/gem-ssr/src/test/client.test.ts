import './dom';

import test from 'node:test';

import { createStore, type GemElement } from '@mantou/gem';
import { render as litRender } from '@mantou/gem/lib/lit-html';

import { defineLazy, GemServerElement, setServerElementLoader } from '../client';
import { hydrateContainer } from '../client/hydration';
import { getServerElementKey, ssrContext } from '../decorators';
import type { DemoCSSStateElement } from './fixtures/css-states';
import { hiddenServerElement } from './fixtures/hidden';
import { counter, type DemoServerMethodElement } from './fixtures/server';
import { theme } from './fixtures/themes';
import { ssr } from './ssr';

import '../client';

function mount(html: string) {
  const container = document.createElement('div');
  container.innerHTML = html;
  document.body.append(container);
  return container;
}

test('stores: initializes keyed stores with server values', async ({ assert }) => {
  mount(await ssr('stores.ts', 'withStore', 'bob'));
  assert.equal(createStore({ nickname: 'guest' }, 'user').nickname, 'bob');
  assert.equal(createStore({ nickname: 'guest' }).nickname, 'guest', 'A store without a key will not be restored');
});

test('theme: generates consistent variable names for keyed themes on the server and client', async ({ assert }) => {
  const html = await ssr('themes.ts', 'themed');
  assert.equal(theme.textColor, 'var(--text-color-app-theme)');
  assert.equal(html.includes('--text-color-app-theme:red;'), true, 'Variable names defined on the server side');
  assert.equal(html.includes(`color: ${theme.textColor};`), true, 'Variable names used on the server side');
});

test('theme: emits instance styles on the first render', async ({ assert }) => {
  const html = await ssr('themes.ts', 'buttons');
  assert.deepEqual(html.match(/--bg-button:[^;]*;/g), ['--bg-button:red;', '--bg-button:blue;']);
});

test('@server: restores state and reuses DOM nodes on the client', async ({ assert }) => {
  const html = await ssr('server.ts', 'outer');
  counter.calls = 0;
  const container = document.createElement('div');
  container.innerHTML = html;
  const b = container.querySelector('b')!;
  const i = container.querySelector('i')!;
  document.body.append(container);
  const outer = container.querySelector('app-server-outer')!;
  assert.equal(outer.hasAttribute('ssr-state'), false, 'Remove the state attribute');
  assert.equal(container.querySelector('b'), b);
  assert.equal(container.querySelector('i'), i, 'After state recovery, the v-if branch remains consistent');
  assert.equal(b.textContent, '<outer>');
  assert.equal(i.textContent, 'inner');
  assert.equal(ssrContext.restoredElements.has(outer as GemElement), true);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(counter.calls, 0, 'Skip the first round of side effects after recovery');
  assert.equal(ssrContext.restoredElements.has(outer as GemElement), false);
});

test('@server: skips execution before the first effect after state restoration', async ({ assert }) => {
  const container = mount(await ssr('server.ts', 'method'));
  counter.methodCalls = 0;
  const restored = container.querySelector<DemoServerMethodElement>('app-server-method')!;
  restored.load();
  assert.equal(counter.methodCalls, 0, 'Skipped for state-restored elements');
  const created = document.createElement('app-server-method') as DemoServerMethodElement;
  document.body.append(created);
  created.load();
  assert.equal(counter.methodCalls, 1, 'Elements created by the client are executed normally');
  await new Promise((resolve) => setTimeout(resolve));
  restored.load();
  assert.equal(counter.methodCalls, 2, 'Proceed normally after the first round of side effects');
});

test('server-only elements: reuse initial HTML and fetch it for new instances', async ({ assert }) => {
  const html = await ssr('server-element.ts', 'serverElement');
  const calls: unknown[][] = [];
  setServerElementLoader(async (...args) => {
    calls.push(args);
    return html;
  });
  customElements.define('app-server-element', class extends GemServerElement {});
  const container = mount(html);
  const ssrElement = container.querySelector('app-server-element')!;
  assert.equal(ssrElement.hasAttribute('ssr-server'), false);
  assert.match(ssrElement.textContent!, /a:1:loaded/);
  assert.equal(calls.length, 0, 'Skip the initial fetch during hydration');

  const element = document.createElement('app-server-element');
  element.setAttribute('text', 'a');
  Object.assign(element, { data: { n: 1 } });
  document.body.append(element);
  await new Promise((resolve) => setTimeout(resolve));
  assert.deepEqual(calls, [
    [
      getServerElementKey('app-server-element', { text: 'a' }, { data: { n: 1 } }),
      'app-server-element',
      { text: 'a' },
      { data: { n: 1 } },
    ],
  ]);
  assert.match(element.textContent!, /a:1:loaded/);

  element.setAttribute('text', 'a');
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(calls.length, 1, 'Does not retrieve when setting the same value');

  element.setAttribute('text', 'b');
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(calls.length, 2, 'Refresh when attribute changes');
  assert.equal(calls[1][0], getServerElementKey('app-server-element', { text: 'b' }, { data: { n: 1 } }));
});

test('server-only elements: fetch HTML when a hidden element becomes visible', async ({ assert }) => {
  const html = await ssr('server-element.ts', 'hiddenServerElement', false);
  assert.doesNotMatch(html, /ssr-server/, 'Hidden elements have no server-side content');
  const source = await ssr('server-element.ts', 'serverElement');
  let calls = 0;
  setServerElementLoader(async () => {
    calls++;
    return source;
  });
  if (!customElements.get('app-server-element')) {
    customElements.define('app-server-element', class extends GemServerElement {});
  }
  const container = mount(html);
  hydrateContainer(hiddenServerElement(false), container);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(calls, 0, 'Do not fetch when hidden');
  litRender(hiddenServerElement(true), container);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(calls, 1, 'Fetch the HTML when the element becomes visible');
  assert.match(container.querySelector('app-server-element')!.textContent!, /a:1:loaded/);
  container.remove();
});

test('lazy views: replay the interaction that triggered loading', async ({ assert }) => {
  const clicks: string[] = [];
  let loads = 0;
  class LazyElement extends HTMLElement {
    constructor() {
      super();
      this.addEventListener('click', (evt) => clicks.push((evt.target as Element).localName));
    }
  }
  // Lazy-loaded asynchronously, just like `import()`
  defineLazy('app-lazy', async () => {
    loads++;
    await Promise.resolve();
    customElements.define('app-lazy', LazyElement);
  });
  const container = mount('<app-lazy><button></button></app-lazy>');
  let outerClicks = 0;
  container.addEventListener('click', () => outerClicks++);
  assert.equal(customElements.get('app-lazy'), undefined, 'Do not load before interaction');
  container.querySelector('button')!.click();
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(loads, 1);
  assert.deepEqual(clicks, ['button'], 'Replays the event that triggered loading');
  assert.equal(outerClicks, 1, 'Other listeners receive only replayed events');
});

test('lazy views: load server-rendered elements on page load with `on: load`', async ({ assert }) => {
  let loads = 0;
  mount('<app-lazy-load ssr-server=""></app-lazy-load>');
  defineLazy(
    'app-lazy-load',
    async () => {
      loads++;
      customElements.define('app-lazy-load', class extends HTMLElement {});
    },
    { on: 'load' },
  );
  // Page has been loaded, waiting for idle state
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(loads, 1);
  // Do not load if no elements are present on the page.
  let unused = 0;
  defineLazy('app-lazy-unused', async () => void unused++, { on: 'load' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(unused, 0);
});

test('lazy views: load elements entering the viewport with `on: visible`', async ({ assert }) => {
  const observed: Element[] = [];
  let callback: IntersectionObserverCallback;
  (globalThis as any).IntersectionObserver = class {
    constructor(cb: IntersectionObserverCallback) {
      callback = cb;
    }
    observe(ele: Element) {
      if (!observed.includes(ele)) observed.push(ele);
    }
    unobserve(ele: Element) {
      observed.splice(observed.indexOf(ele), 1);
    }
  };
  let loads = 0;
  const container = mount(
    '<div><app-lazy-visible ssr-server=""></app-lazy-visible></div><app-lazy-visible ssr-server="pending" inert></app-lazy-visible>',
  );
  // Elements in declarative Shadow DOM
  container.firstElementChild!.attachShadow({ mode: 'open' }).innerHTML =
    '<app-lazy-visible ssr-server=""></app-lazy-visible>';
  defineLazy(
    'app-lazy-visible',
    async () => {
      loads++;
      customElements.define('app-lazy-visible', class extends HTMLElement {});
    },
    { on: 'visible' },
  );
  assert.equal(observed.length, 2, 'Skip the placeholder when registering');
  assert.equal(
    observed.some((ele) => ele.hasAttribute('inert')),
    false,
  );
  const pending = mount('<app-lazy-visible ssr-server="pending" inert></app-lazy-visible>');
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(observed.length, 2, 'Skip placeholders inserted by the parser');
  pending.remove();
  assert.equal(loads, 0, 'Do not load before entering the viewport');
  callback!([{ target: observed[0], isIntersecting: true } as any], {} as any);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(loads, 1);
  assert.equal(observed.length, 1, 'Elements already loaded are no longer observed');
  delete (globalThis as any).IntersectionObserver;
});

test('lazy views: fetch HTML on creation and load the component on interaction', async ({ assert }) => {
  const calls: unknown[][] = [];
  setServerElementLoader(async (...args) => {
    calls.push(args);
    return '<app-lazy-created ssr-state="[]" ssr-server=""><b>server</b><app-lazy-created ssr-server=""></app-lazy-created></app-lazy-created>';
  });
  let loads = 0;
  defineLazy('app-lazy-created', async () => {
    loads++;
    customElements.define('app-lazy-created', class extends HTMLElement {});
  });
  const element = document.createElement('app-lazy-created');
  element.setAttribute('text', 'a');
  document.body.append(element);
  await new Promise((resolve) => setTimeout(resolve));
  assert.deepEqual(calls, [
    [getServerElementKey('app-lazy-created', { text: 'a' }, {}), 'app-lazy-created', { text: 'a' }, {}],
  ]);
  assert.equal(element.querySelector('b')?.textContent, 'server');
  assert.equal(element.getAttribute('ssr-state'), '[]', 'Restores state during hydration');
  assert.equal(element.hasAttribute('ssr-server'), true, 'Keep upgrade flag, do not retrieve during move');
  element.after(element);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(calls.length, 1, 'Nested and moved elements are not fetched again');
  assert.equal(loads, 0, 'Do not load before interaction');
  element.querySelector('b')!.click();
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(loads, 1);
  element.remove();
});

test('rerenders mismatched templates on the client during hydration', async ({ assert, mock }) => {
  const warn = mock.method(console, 'warn', () => {});
  const container = mount(await ssr('mismatch.ts', 'mismatch'));
  const div = container.querySelector('app-mismatch div')!;
  await import('./fixtures/mismatch');
  assert.equal(container.querySelector('app-mismatch div'), div, 'Reuse nodes for consistent template sections');
  assert.equal(div.querySelector('p'), null);
  assert.equal(div.textContent, 'clientb');
  assert.equal(warn.mock.callCount(), 1);
});

test('waits for parent hydration before rendering elements with bound properties', async ({ assert, mock }) => {
  const warn = mock.method(console, 'warn', () => {});
  const html = await ssr('props.ts', 'props');
  assert.match(
    html,
    /<app-props-child ssr-props="" ssr-css-states="gem-element gem-style-boundary">/,
    'Mark elements whose properties are set by the parent template',
  );
  const container = mount(html);
  const b = container.querySelector('app-props-child b');
  const { renders } = await import('./fixtures/props');
  const child = container.querySelector('app-props-child')!;
  assert.deepEqual(renders, ['a'], 'First render has a property');
  assert.equal(child.hasAttribute('ssr-props'), false);
  assert.equal(child.querySelector('b'), b);
  assert.equal(warn.mock.callCount(), 0);
});

test('restores properties on children of server-only elements', async ({ assert }) => {
  const html = await ssr('server-element.ts', 'serverProps');
  assert.match(html, /<app-props-child ssr-props="\{&quot;item&quot;:\{&quot;name&quot;:&quot;s&quot;\}\}"/);
  customElements.define('app-server-props', class extends GemServerElement {});
  const container = mount(html);
  const b = container.querySelector('app-server-props b');
  const { renders } = await import('./fixtures/props');
  const child = container.querySelector('app-server-props app-props-child')!;
  assert.equal(renders.includes(''), false, 'First render has a property');
  assert.equal(child.hasAttribute('ssr-props'), false);
  assert.deepEqual((child as any).item, { name: 's' });
  assert.equal(child.querySelector('b'), b);
});

test('CSS states: match server attributes and restore state during hydration', async ({ assert }) => {
  const html = await ssr('css-states.ts', 'cssState');
  assert.match(html, /<app-css-state ssr-state="\[\]" ssr-css-states="gem-element gem-style-boundary open">/);
  assert.match(html, /:scope:is\(:state\(open\),\[ssr-css-states~="open"\]\)/);
  const element = mount(html).querySelector<DemoCSSStateElement>('app-css-state')!;
  await import('./fixtures/css-states');
  assert.equal(element.hasAttribute('ssr-css-states'), false, 'Remove attribute');
  assert.equal(element.open, true);
});

test('client-only elements: render on the client while the parent hydrates', async ({ assert }) => {
  const container = mount(await ssr('client-element.ts', 'clientElement'));
  const b = container.querySelector('app-client-parent > b');
  const { renders } = await import('./fixtures/client-element');
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(container.querySelector('app-client-parent > b'), b, 'Parent template reuses node');
  assert.equal(container.querySelector('app-client-element p')!.textContent, 'a:1');
  assert.equal(renders.at(-1), 'a:1');
});
