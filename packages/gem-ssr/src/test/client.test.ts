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

test('stores: 创建有 key 的 store 时使用服务端的值', async ({ assert }) => {
  mount(await ssr('stores.ts', 'withStore', 'bob'));
  assert.equal(createStore({ nickname: 'guest' }, 'user').nickname, 'bob');
  assert.equal(createStore({ nickname: 'guest' }).nickname, 'guest', '没有 key 的 store 不恢复');
});

test('theme: 有 key 的主题服务端和客户端的变量名一致', async ({ assert }) => {
  const html = await ssr('themes.ts', 'themed');
  assert.equal(theme.textColor, 'var(--text-color-app-theme)');
  assert.equal(html.includes('--text-color-app-theme:red;'), true, '服务端定义的变量名');
  assert.equal(html.includes(`color: ${theme.textColor};`), true, '服务端使用的变量名');
});

test('theme: 首次渲染时输出每个元素的实例主题', async ({ assert }) => {
  const html = await ssr('themes.ts', 'buttons');
  assert.deepEqual(html.match(/--bg-button:[^;]*;/g), ['--bg-button:red;', '--bg-button:blue;']);
});

test('@server: 客户端恢复状态，复用节点', async ({ assert }) => {
  const html = await ssr('server.ts', 'outer');
  counter.calls = 0;
  const container = document.createElement('div');
  container.innerHTML = html;
  const b = container.querySelector('b')!;
  const i = container.querySelector('i')!;
  document.body.append(container);
  const outer = container.querySelector('app-server-outer')!;
  assert.equal(outer.hasAttribute('ssr-state'), false, '移除状态属性');
  assert.equal(container.querySelector('b'), b);
  assert.equal(container.querySelector('i'), i, '恢复状态后 v-if 分支保持一致');
  assert.equal(b.textContent, '<outer>');
  assert.equal(i.textContent, 'inner');
  assert.equal(ssrContext.restoredElements.has(outer as GemElement), true);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(counter.calls, 0, '恢复状态后跳过首轮副作用');
  assert.equal(ssrContext.restoredElements.has(outer as GemElement), false);
});

test('@server: 恢复状态后首轮副作用之前跳过执行', async ({ assert }) => {
  const container = mount(await ssr('server.ts', 'method'));
  counter.methodCalls = 0;
  const restored = container.querySelector<DemoServerMethodElement>('app-server-method')!;
  restored.load();
  assert.equal(counter.methodCalls, 0, '恢复状态的元素跳过');
  const created = document.createElement('app-server-method') as DemoServerMethodElement;
  document.body.append(created);
  created.load();
  assert.equal(counter.methodCalls, 1, '客户端创建的元素正常执行');
  await new Promise((resolve) => setTimeout(resolve));
  restored.load();
  assert.equal(counter.methodCalls, 2, '首轮副作用之后正常执行');
});

test('纯服务端元素：首屏使用服务端内容，客户端创建时获取 HTML', async ({ assert }) => {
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
  assert.equal(calls.length, 0, '首屏不获取');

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
  assert.equal(calls.length, 1, '设置相同的值时不获取');

  element.setAttribute('text', 'b');
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(calls.length, 2, 'attribute 改变时重新获取');
  assert.equal(calls[1][0], getServerElementKey('app-server-element', { text: 'b' }, { data: { n: 1 } }));
});

test('纯服务端元素：服务端隐藏的元素显示时获取 HTML', async ({ assert }) => {
  const html = await ssr('server-element.ts', 'hiddenServerElement', false);
  assert.doesNotMatch(html, /ssr-server/, '隐藏的元素没有服务端内容');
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
  assert.equal(calls, 0, '隐藏时不获取');
  litRender(hiddenServerElement(true), container);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(calls, 1, '显示时获取');
  assert.match(container.querySelector('app-server-element')!.textContent!, /a:1:loaded/);
  container.remove();
});

test('延时视图：交互时加载并重放事件', async ({ assert }) => {
  const clicks: string[] = [];
  let loads = 0;
  class LazyElement extends HTMLElement {
    constructor() {
      super();
      this.addEventListener('click', (evt) => clicks.push((evt.target as Element).localName));
    }
  }
  // 和 `import()` 一样异步加载
  defineLazy('app-lazy', async () => {
    loads++;
    await Promise.resolve();
    customElements.define('app-lazy', LazyElement);
  });
  const container = mount('<app-lazy><button></button></app-lazy>');
  let outerClicks = 0;
  container.addEventListener('click', () => outerClicks++);
  assert.equal(customElements.get('app-lazy'), undefined, '交互前不加载');
  container.querySelector('button')!.click();
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(loads, 1);
  assert.deepEqual(clicks, ['button'], '重放触发加载的事件');
  assert.equal(outerClicks, 1, '其他监听器只收到重放的事件');
});

test('延时视图：`on: load` 页面加载完时加载服务端渲染的元素', async ({ assert }) => {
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
  // 页面已经加载完，等待空闲
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(loads, 1);
  // 页面中没有元素时不加载
  let unused = 0;
  defineLazy('app-lazy-unused', async () => void unused++, { on: 'load' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(unused, 0);
});

test('延时视图：`on: visible` 元素进入视口时加载', async ({ assert }) => {
  const observed: Element[] = [];
  let callback: IntersectionObserverCallback;
  (globalThis as any).IntersectionObserver = class {
    constructor(cb: IntersectionObserverCallback) {
      callback = cb;
    }
    observe(ele: Element) {
      observed.push(ele);
    }
    unobserve(ele: Element) {
      observed.splice(observed.indexOf(ele), 1);
    }
  };
  let loads = 0;
  const container = mount('<div><app-lazy-visible ssr-server=""></app-lazy-visible></div>');
  // 声明式 Shadow DOM 中的元素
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
  assert.equal(observed.length, 2);
  assert.equal(loads, 0, '进入视口前不加载');
  callback!([{ target: observed[0], isIntersecting: true } as any], {} as any);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(loads, 1);
  assert.equal(observed.length, 1, '已经加载的元素不再观察');
  delete (globalThis as any).IntersectionObserver;
});

test('延时视图：客户端创建时获取 HTML，交互时再加载', async ({ assert }) => {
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
  assert.equal(element.getAttribute('ssr-state'), '[]', '水合时恢复状态');
  assert.equal(element.hasAttribute('ssr-server'), true, '升级前保留标记，移动时不再获取');
  element.after(element);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(calls.length, 1, '嵌套的元素和移动的元素不再获取');
  assert.equal(loads, 0, '交互前不加载');
  element.querySelector('b')!.click();
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(loads, 1);
  element.remove();
});

test('水合时模板和服务端不一致，由客户端重新渲染', async ({ assert, mock }) => {
  const warn = mock.method(console, 'warn', () => {});
  const container = mount(await ssr('mismatch.ts', 'mismatch'));
  const div = container.querySelector('app-mismatch div')!;
  await import('./fixtures/mismatch');
  assert.equal(container.querySelector('app-mismatch div'), div, '模板一致的部分复用节点');
  assert.equal(div.querySelector('p'), null);
  assert.equal(div.textContent, 'clientb');
  assert.equal(warn.mock.callCount(), 1);
});

test('父模版设置了 property 的元素在父模版水合后才渲染', async ({ assert, mock }) => {
  const warn = mock.method(console, 'warn', () => {});
  const html = await ssr('props.ts', 'props');
  assert.match(
    html,
    /<app-props-child ssr-props="" ssr-css-states="gem-element gem-style-boundary">/,
    '标记父模版设置了 property 的元素',
  );
  const container = mount(html);
  const b = container.querySelector('app-props-child b');
  const { renders } = await import('./fixtures/props');
  const child = container.querySelector('app-props-child')!;
  assert.deepEqual(renders, ['a'], '首次渲染就有 property');
  assert.equal(child.hasAttribute('ssr-props'), false);
  assert.equal(child.querySelector('b'), b, '复用节点');
  assert.equal(warn.mock.callCount(), 0);
});

test('纯服务端元素中的元素使用服务端输出的 property', async ({ assert }) => {
  const html = await ssr('server-element.ts', 'serverProps');
  assert.match(html, /<app-props-child ssr-props="\{&quot;item&quot;:\{&quot;name&quot;:&quot;s&quot;\}\}"/);
  customElements.define('app-server-props', class extends GemServerElement {});
  const container = mount(html);
  const b = container.querySelector('app-server-props b');
  const { renders } = await import('./fixtures/props');
  const child = container.querySelector('app-server-props app-props-child')!;
  assert.equal(renders.includes(''), false, '首次渲染就有 property');
  assert.equal(child.hasAttribute('ssr-props'), false);
  assert.deepEqual((child as any).item, { name: 's' });
  assert.equal(child.querySelector('b'), b, '复用节点');
});

test('CSS 状态：服务端输出 attribute，样式同时匹配，水合时恢复', async ({ assert }) => {
  const html = await ssr('css-states.ts', 'cssState');
  assert.match(html, /<app-css-state ssr-state="\[\]" ssr-css-states="gem-element gem-style-boundary open">/);
  assert.match(html, /:scope:is\(:state\(open\),\[ssr-css-states~="open"\]\)/);
  const element = mount(html).querySelector<DemoCSSStateElement>('app-css-state')!;
  await import('./fixtures/css-states');
  assert.equal(element.hasAttribute('ssr-css-states'), false, '移除 attribute');
  assert.equal(element.open, true);
});

test('纯客户端元素：父模版水合，元素在客户端渲染', async ({ assert }) => {
  const container = mount(await ssr('client-element.ts', 'clientElement'));
  const b = container.querySelector('app-client-parent > b');
  const { renders } = await import('./fixtures/client-element');
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(container.querySelector('app-client-parent > b'), b, '父模版复用节点');
  assert.equal(container.querySelector('app-client-element p')!.textContent, 'a:1');
  assert.equal(renders.at(-1), 'a:1');
});
