import '../lib/shim';

import test from 'node:test';

import { createState, customElement, fallback, GemElement, html, mounted, template } from '@mantou/gem';
import { GemLightRouteElement } from '@mantou/gem/elements/route';
import { GemUseElement } from '@mantou/gem/elements/use';
import { createDecoratorTheme } from '@mantou/gem/helper/theme';

import { render, renderServerElement, renderToString } from '..';
import { getServerElementKey, server, ssrContext } from '../decorators';
import { clientElement } from './fixtures/client-element';
import { lazyElement, serverElement } from './fixtures/server-element';

const labelTheme = createDecoratorTheme({ color: '' }, 'label');

@customElement('app-themed-label')
export class ThemedLabel extends GemElement {
  @labelTheme()
  #theme = () => ({ color: 'green' });
}

test('流式输出：同一批 Light DOM 实例主题更新后一起输出', async ({ assert }) => {
  const chunks = render(html`<app-themed-label></app-themed-label><app-themed-label></app-themed-label>`);
  const first = await chunks.next();
  assert.deepEqual(first.value.match(/--color-label:[^;]*;/g), ['--color-label:green;', '--color-label:green;']);
  assert.equal((await chunks.next()).done, true);
});

let calls = 0;

@customElement('app-server-inner')
export class DemoServerInnerElement extends GemElement {
  #state = createState({ text: '' });

  @server()
  @mounted()
  #load = async () => {
    calls++;
    this.#state({ text: await Promise.resolve('inner') });
  };

  @template()
  #render = () => html`<i>${this.#state.text}</i>`;
}

@customElement('app-server-outer')
export class DemoServerOuterElement extends GemElement {
  #state = createState({ loaded: false, text: '' });

  @server()
  @mounted()
  #load = async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 10));
    this.#state({ loaded: true, text: '<outer>' });
  };

  @template()
  #render = () => html`
    <b>${this.#state.text}</b>
    <app-server-inner v-if=${this.#state.loaded}></app-server-inner>
  `;
}

test('@server: 等待执行完成，包括新渲染的元素，并输出状态', async ({ assert }) => {
  calls = 0;
  const result = await renderToString(html`<app-server-outer></app-server-outer>`);
  assert.equal(calls, 2);
  assert.match(result, /<b><!--\?lit\$\d+\$-->&lt;outer&gt;<\/b>/);
  assert.match(result, /<i><!--\?lit\$\d+\$-->inner<\/i>/);
  assert.match(
    result,
    /<app-server-outer ssr-state="\[{&quot;loaded&quot;:true,&quot;text&quot;:&quot;<outer>&quot;}\]" ssr-css-states="gem-element gem-style-boundary">/,
  );
  assert.match(
    result,
    /<app-server-inner ssr-state="\[{&quot;text&quot;:&quot;inner&quot;}\]" ssr-css-states="gem-element gem-style-boundary">/,
  );
});

test('@server: 没有服务端方法的元素不输出状态', async ({ assert }) => {
  const result = await renderToString(html`<app-server-inner></app-server-inner><p></p>`);
  assert.doesNotMatch(result.replace('<app-server-inner ssr-state', ''), /ssr-state/);
});

let resolveSlow: (v: string) => void;

@customElement('app-server-slow')
export class DemoServerSlowElement extends GemElement {
  #state = createState({ text: '' });

  @server()
  #load = async () => this.#state({ text: await new Promise<string>((resolve) => (resolveSlow = resolve)) });

  @template()
  #render = () => html`<i>${this.#state.text}</i>`;
}

test('流式输出：异步内容完成前先输出前面的内容', async ({ assert }) => {
  const iterator = render(html`<p>before</p><app-server-slow></app-server-slow><p>after</p>`);
  const first = await iterator.next();
  assert.match(first.value!, /<p>before<\/p>$/);
  resolveSlow('slow');
  let rest = '';
  for await (const chunk of iterator) rest += chunk;
  assert.match(
    rest,
    /^<app-server-slow[^>]*><!--#\w+--><i><!--\?lit\$\d+\$-->slow<\/i><\/app-server-slow><p>after<\/p>$/,
  );
});

@customElement('app-server-delay')
export class DemoServerDelayElement extends GemElement {
  @server()
  #load = () => new Promise((resolve) => setTimeout(resolve, 50));
}

test('流式输出：并行等待多个异步元素', async ({ assert }) => {
  const start = performance.now();
  await renderToString(html`<app-server-delay></app-server-delay><app-server-delay></app-server-delay>`);
  assert.equal(performance.now() - start < 90, true, '并行执行');
});

@customElement('app-server-error')
export class DemoServerErrorElement extends GemElement {
  #state = createState({ text: 'loading' });

  @server()
  #load = () => Promise.reject(new Error('load failed'));

  @template()
  #render = () => html`<i>${this.#state.text}</i>`;
}

@customElement('app-server-error-fallback')
export class DemoServerErrorFallbackElement extends GemElement {
  @server()
  #load = () => Promise.reject(new Error('load failed'));

  @fallback()
  #fallback = (err: Error) => html`<b>${err.message}</b>`;
}

test('`@server` 方法出错时继续渲染，不输出状态，由客户端重新执行', async ({ assert, mock }) => {
  const error = mock.method(console, 'error', () => {});
  const result = await renderToString(
    html`<app-server-delay></app-server-delay><app-server-error></app-server-error><p>after</p>`,
  );
  assert.match(
    result,
    /<app-server-error ssr-css-states="gem-element gem-style-boundary"><!--[^>]*--><i><!--[^>]*-->loading<\/i><\/app-server-error><p>after<\/p>/,
  );
  assert.equal(error.mock.callCount(), 1, '服务端输出错误');
});

test('`@server` 方法出错时输出 `@fallback` 的内容', async ({ assert, mock }) => {
  const error = mock.method(console, 'error', () => {});
  const result = await renderToString(html`<app-server-error-fallback></app-server-error-fallback><p>after</p>`);
  assert.match(result, /<b><!--[^>]*-->load failed<\/b><\/app-server-error-fallback><p>after<\/p>/);
  assert.doesNotMatch(result, /ssr-state/);
  assert.equal(error.mock.callCount(), 0, '`@fallback` 处理了错误');
});

test('提前结束读取时，之后的异步错误不会成为未处理的 rejection', async ({ assert }) => {
  const errors: unknown[] = [];
  const onRejection = (err: unknown) => errors.push(err);
  process.on('unhandledRejection', onRejection);
  const chunks = render(html`<p>head</p><app-server-error></app-server-error>`);
  await chunks.next();
  await chunks.return(undefined);
  await new Promise((resolve) => setTimeout(resolve, 10));
  process.off('unhandledRejection', onRejection);
  assert.deepEqual(errors, []);
});

test('提前结束读取时中止渲染，不再渲染新的元素', async ({ assert }) => {
  calls = 0;
  const chunks = render(html`<p>head</p><app-server-outer></app-server-outer>`);
  await chunks.next();
  await chunks.return(undefined);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(calls, 1, '已经开始的外层任务完成，内层元素没有创建');
});

test('`signal` 中止时渲染失败', async ({ assert }) => {
  const controller = new AbortController();
  const result = renderToString(html`<app-server-outer></app-server-outer>`, { signal: controller.signal });
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
});

@customElement('app-render-error')
export class DemoRenderErrorElement extends GemElement {
  @template()
  #render = (): never => {
    throw new Error('render failed');
  };
}

test('元素渲染出错时渲染失败', async ({ assert }) => {
  await assert.rejects(renderToString(html`<app-render-error></app-render-error>`), /render failed/);
});

@customElement('app-render-fallback')
export class DemoRenderFallbackElement extends GemElement {
  @template()
  #render = (): never => {
    throw new Error('render failed');
  };

  @fallback()
  #fallback = (err: Error) => html`<b>${err.message}</b>`;
}

test('元素渲染出错时输出 `@fallback` 的内容', async ({ assert }) => {
  const result = await renderToString(html`<app-render-fallback></app-render-fallback>`);
  assert.match(result, /<b><!--\?lit\$\d+\$-->render failed<\/b>/);
});

customElements.define('app-route', GemLightRouteElement);

test('路由加载出错时渲染失败', async ({ assert }) => {
  const routes = [{ pattern: '*', getContent: () => Promise.reject(new Error('route failed')) }];
  await assert.rejects(renderToString(html`<app-route .routes=${routes}></app-route>`), /route failed/);
});

customElements.define('app-use', GemUseElement);

test('`<gem-use>` 输出字符串内容', async ({ assert }) => {
  const result = await renderToString(html`<app-use .element=${'<svg><path d="M0"></path></svg>'}></app-use>`);
  assert.match(result, /<svg><path d="M0"><\/path><\/svg>/);
});

test('纯服务端元素：保留样式，不输出状态，收集 HTML', async ({ assert }) => {
  const serverElements = new Map<string, string>();
  const result = await renderToString(serverElement(), { serverElements });
  assert.match(result, /<app-server-element text="a" ssr-server="" ssr-css-states="gem-element gem-style-boundary">/);
  assert.match(result, /<style>[^<]*color: ?red/, '样式不会在水合时移除');
  assert.doesNotMatch(result, /ssr-state|ssr-style/);
  assert.match(result, /<p>.*a.*1.*loaded.*<\/p>/, '执行服务端方法');
  const key = getServerElementKey('app-server-element', { text: 'a' }, { data: { n: 1 } });
  assert.deepEqual([...serverElements.keys()], [key]);
  assert.equal(result.includes(serverElements.get(key)!), true);
});

test('延时视图：输出状态和水合时移除的样式，收集 HTML', async ({ assert }) => {
  const serverElements = new Map<string, string>();
  const result = await renderToString(lazyElement(), { serverElements });
  assert.match(
    result,
    /<app-lazy-element text="a" ssr-state="[^"]*loaded[^"]*" ssr-server="" ssr-css-states="gem-element gem-style-boundary">/,
  );
  assert.match(result, /<style ssr-style>[^<]*color: ?blue/, '客户端导航时也有样式');
  const key = getServerElementKey('app-lazy-element', { text: 'a' }, {});
  assert.deepEqual([...serverElements.keys()], [key]);
  assert.equal(result.includes(serverElements.get(key)!), true);
});

test('纯客户端元素：输出成普通元素，不渲染', async ({ assert }) => {
  const result = await renderToString(clientElement());
  assert.match(result, /<app-client-element text="a"><\/app-client-element>/);
  assert.doesNotMatch(result, /<p>|ssr-props|ssr-server/);
  await assert.rejects(renderServerElement('app-client-element', {}, {}), /not a server element/);
});

test('renderServerElement：渲染纯服务端元素', async ({ assert }) => {
  const result = await renderServerElement('app-server-element', { text: 'b' }, { data: { n: 2 } });
  assert.match(result, /<p>.*b.*2.*loaded.*<\/p>/);
  await assert.rejects(renderServerElement('app-server-inner', {}, {}), /not a server element/);
  assert.match(await renderServerElement('app-lazy-element', { text: 'b' }, {}), /<p>.*b.*loaded.*<\/p>/, '延时视图');
  await assert.rejects(
    renderServerElement('app-server-element', { 'x><script>alert(1)</script': '' }, {}),
    /invalid attribute name/,
  );
  assert.doesNotMatch(result, /gem-ssr-stores/, '片段不输出 store');
});
