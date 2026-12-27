import '../lib/shim';

import test from 'node:test';

import {
  adoptedStyle,
  attribute,
  createState,
  css,
  customElement,
  fallback,
  GemElement,
  html,
  mounted,
  property,
  shadow,
  template,
} from '@mantou/gem';
import { GemLightRouteElement } from '@mantou/gem/elements/route';
import { GemUseElement } from '@mantou/gem/elements/use';
import { createDecoratorTheme } from '@mantou/gem/helper/theme';

import { render, renderServerElement, renderToString } from '..';
import { getServerElementKey, server, ssrContext, stream } from '../decorators';
import { clientElement } from './fixtures/client-element';
import { lazyElement, serverElement } from './fixtures/server-element';

const labelTheme = createDecoratorTheme({ color: '' }, 'label');

@customElement('app-themed-label')
export class ThemedLabel extends GemElement {
  @labelTheme()
  #theme = () => ({ color: 'green' });
}

test('streams updated light DOM instance themes together in one batch', async ({ assert }) => {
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

test('@server: waits for newly rendered elements before serializing state', async ({ assert }) => {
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

test('@server: omits state for elements without server methods', async ({ assert }) => {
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

test('streams preceding content before asynchronous elements resolve', async ({ assert }) => {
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

test('waits for asynchronous elements in parallel', async ({ assert }) => {
  const start = performance.now();
  await renderToString(html`<app-server-delay></app-server-delay><app-server-delay></app-server-delay>`);
  assert.equal(performance.now() - start < 90, true, 'Render independent elements in parallel');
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

test('skips state serialization and lets the client retry failed `@server` methods', async ({ assert, mock }) => {
  const error = mock.method(console, 'error', () => {});
  const result = await renderToString(
    html`<app-server-delay></app-server-delay><app-server-error></app-server-error><p>after</p>`,
  );
  assert.match(
    result,
    /<app-server-error ssr-css-states="gem-element gem-style-boundary"><!--[^>]*--><i><!--[^>]*-->loading<\/i><\/app-server-error><p>after<\/p>/,
  );
  assert.equal(error.mock.callCount(), 1);
});

test('renders `@fallback` content when an `@server` method fails', async ({ assert, mock }) => {
  const error = mock.method(console, 'error', () => {});
  const result = await renderToString(html`<app-server-error-fallback></app-server-error-fallback><p>after</p>`);
  assert.match(result, /<b><!--[^>]*-->load failed<\/b><\/app-server-error-fallback><p>after<\/p>/);
  assert.doesNotMatch(result, /ssr-state/);
  assert.equal(error.mock.callCount(), 0, 'The fallback handles the error');
});

test('handles late promise rejections after the reader stops', async ({ assert }) => {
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

test('stops rendering new elements when the reader closes early', async ({ assert }) => {
  calls = 0;
  const chunks = render(html`<p>head</p><app-server-outer></app-server-outer>`);
  await chunks.next();
  await chunks.return(undefined);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(calls, 1, 'Outer task completed; inner elements not created');
});

test('rejects the render when `signal` is aborted', async ({ assert }) => {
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

test('propagates element rendering errors', async ({ assert }) => {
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

test('renders `@fallback` content on element rendering errors', async ({ assert }) => {
  const result = await renderToString(html`<app-render-fallback></app-render-fallback>`);
  assert.match(result, /<b><!--\?lit\$\d+\$-->render failed<\/b>/);
});

customElements.define('app-route', GemLightRouteElement);

test('propagates route loading errors', async ({ assert }) => {
  const routes = [{ pattern: '*', getContent: () => Promise.reject(new Error('route failed')) }];
  await assert.rejects(renderToString(html`<app-route .routes=${routes}></app-route>`), /route failed/);
});

customElements.define('app-use', GemUseElement);

test('renders string content from `<gem-use>`', async ({ assert }) => {
  const result = await renderToString(html`<app-use .element=${'<svg><path d="M0"></path></svg>'}></app-use>`);
  assert.match(result, /<svg><path d="M0"><\/path><\/svg>/);
});

test('server-only elements: collect HTML and preserve styles without serializing state', async ({ assert }) => {
  const serverElements = new Map<string, string>();
  const result = await renderToString(serverElement(), { serverElements });
  assert.match(result, /<app-server-element text="a" ssr-server="" ssr-css-states="gem-element gem-style-boundary">/);
  assert.match(result, /<style>[^<]*color: ?red/, 'Styles are not removed upon hydration');
  assert.doesNotMatch(result, /ssr-state|ssr-style/);
  assert.match(result, /<p>.*a.*1.*loaded.*<\/p>/);
  const key = getServerElementKey('app-server-element', { text: 'a' }, { data: { n: 1 } });
  assert.deepEqual([...serverElements.keys()], [key]);
  assert.equal(result.includes(serverElements.get(key)!), true);
});

test('lazy views: collect HTML and emit state and temporary styles for hydration', async ({ assert }) => {
  const serverElements = new Map<string, string>();
  const result = await renderToString(lazyElement(), { serverElements });
  assert.match(
    result,
    /<app-lazy-element text="a" ssr-state="[^"]*loaded[^"]*" ssr-server="" ssr-css-states="gem-element gem-style-boundary">/,
  );
  assert.match(result, /<style ssr-style>[^<]*color: ?blue/, 'There are styles during client navigation');
  const key = getServerElementKey('app-lazy-element', { text: 'a' }, {});
  assert.deepEqual([...serverElements.keys()], [key]);
  assert.equal(result.includes(serverElements.get(key)!), true);
});

test('emits client-only elements without rendering their contents', async ({ assert }) => {
  const result = await renderToString(clientElement());
  assert.match(result, /<app-client-element text="a"><\/app-client-element>/);
  assert.doesNotMatch(result, /<p>|ssr-props|ssr-server/);
  await assert.rejects(renderServerElement('app-client-element', {}, {}), /not a server element/);
});

test('renderServerElement: renders server-only elements', async ({ assert }) => {
  const result = await renderServerElement('app-server-element', { text: 'b' }, { data: { n: 2 } });
  assert.match(result, /<p>.*b.*2.*loaded.*<\/p>/);
  await assert.rejects(renderServerElement('app-server-inner', {}, {}), /not a server element/);
  assert.match(await renderServerElement('app-lazy-element', { text: 'b' }, {}), /<p>.*b.*loaded.*<\/p>/);
  await assert.rejects(
    renderServerElement('app-server-element', { 'x><script>alert(1)</script': '' }, {}),
    /invalid attribute name/,
  );
  assert.doesNotMatch(result, /gem-ssr-stores/, 'Do not output store for fragments');
});

@customElement('app-stream-item')
@server()
@stream()
class StreamItemElement extends GemElement {
  @attribute name: string;
  @property wait?: Promise<void>;

  #state = createState({ ready: false });

  @server()
  #load = async () => {
    await this.wait;
    this.#state({ ready: true });
  };

  @template()
  #content = () => (this.#state.ready ? html`<b>${this.name}</b>` : html`<i>Loading</i>`);
}

test('native streaming replaces initial templates in completion order', async ({ assert }) => {
  const slow = Promise.withResolvers<void>();
  const fast = Promise.withResolvers<void>();
  const chunks = render(
    html`
      <app-stream-item name="slow" .wait=${slow.promise}></app-stream-item>
      <app-stream-item name="fast" .wait=${fast.promise}></app-stream-item>
      <footer>End</footer>
    `,
    { nativeStreaming: true },
  );
  const shell = (await chunks.next()).value;
  assert.match(
    shell,
    /<\?start name="gem-0">.*Loading.*<\?end>.*<\?start name="gem-1">.*Loading.*<\?end>.*<footer>End/s,
  );
  fast.resolve();
  assert.match((await chunks.next()).value, /^<template for="gem-1">.*fast<\/b>.*<\/template>$/s);
  slow.resolve();
  assert.match((await chunks.next()).value, /^<template for="gem-0">.*slow<\/b>.*<\/template>$/s);
  assert.equal((await chunks.next()).done, true);
});

test('streaming is opt-in and prerendered content stays complete', async ({ assert }) => {
  const result = html`<app-stream-item name="static"></app-stream-item>`;
  const serverElements = new Map<string, string>();
  const expected = await renderToString(result);
  assert.match(expected, /static<\/b>/);
  assert.doesNotMatch(expected, /Loading|<\?start|<template for/);
  for (const options of [{}, { nativeStreaming: true, serverElements }]) {
    let output = '';
    for await (const chunk of render(result, options)) output += chunk;
    assert.equal(output, expected);
  }
  assert.match([...serverElements.values()][0], /static<\/b>/);
});

test('streamed lazy views only serialize state on the completed host', async ({ assert }) => {
  let output = '';
  for await (const chunk of render(lazyElement(), { nativeStreaming: true })) output += chunk;
  const [shell, patch] = output.split('<template for="gem-0">');
  assert.match(shell, /ssr-server="pending" inert/);
  assert.doesNotMatch(shell, /ssr-state|loaded/);
  assert.match(patch, /ssr-state=".*loaded.*" ssr-server=""/);
  assert.doesNotMatch(patch, /pending|inert/);
});

@customElement('app-stream-count')
@stream()
@adoptedStyle(css`span { color: green; }`)
export class StreamCountElement extends GemElement {
  #state = createState({ count: 0 });

  @server()
  #load = async () => this.#state({ count: await Promise.resolve(7) });

  @template()
  #content = () => html`<span>${this.#state.count}</span>`;
}

test('ordinary streamed elements retain styles and hydrate from the final state', async ({ assert }) => {
  let output = '';
  for await (const chunk of render(html`<app-stream-count></app-stream-count>`, { nativeStreaming: true }))
    output += chunk;
  const [shell, patch] = output.split('<template for="gem-0">');
  assert.match(shell, /<style ssr-style>.*0<\/span>/s);
  assert.doesNotMatch(shell, /ssr-state/);
  assert.match(patch, /ssr-state=".*count&quot;:7.*<style ssr-style>.*7<\/span>/s);
  assert.doesNotMatch(output, /ssr-server/);
});

@customElement('app-stream-container')
@shadow()
export class StreamContainerElement extends GemElement {
  @template()
  #content = () => html`<app-stream-count></app-stream-count>`;
}

test('a document patch never targets a marker inside a shadow root', async ({ assert }) => {
  let output = '';
  for await (const chunk of render(html`<app-stream-container></app-stream-container>`, { nativeStreaming: true }))
    output += chunk;
  assert.match(output, /shadowrootmode="open".*7<\/span>/s);
  assert.doesNotMatch(output, /<\?start|<template for/);
});
