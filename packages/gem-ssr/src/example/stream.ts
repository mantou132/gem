import { basename } from 'node:path';

import { createState, customElement, GemElement, html, template } from '@mantou/gem';
import { buildSync } from 'esbuild';
import { Hono } from 'hono';
import { stream as streamResponse } from 'hono/streaming';

import { render } from '..';
import { server, ssr, stream } from '../decorators';

import './elements/stream';
import './elements/stream-counter';
import './elements/stream-lazy';

@customElement('gem-stream-result')
@server()
@stream()
export class GemStreamResultElement extends GemElement {
  #state = createState({ loaded: false });

  @ssr()
  #load = async () => {
    const speed = new URLSearchParams(location.search).has('demo') ? 4 : 1;
    await new Promise((resolve) => setTimeout(resolve, 600 * speed));
    this.#state({ loaded: true });
  };

  @template()
  #content = () => {
    if (!this.#state.loaded) {
      if (new URLSearchParams(location.search).has('empty')) return;
      return html`<article aria-busy="true"><i></i><i></i></article>`;
    }
    return html`
      <article>
        <strong elementtiming="slow">01　@server</strong>
        <gem-stream-counter></gem-stream-counter>
      </article>
    `;
  };
}

export const streaming = new Hono();

// Use separate browser modules so the lazy view's code is only downloaded on interaction.
const client = buildSync({
  stdin: {
    contents: `
      import { defineLazy, GemServerElement } from './src/client';
      import './src/example/elements/stream';
      customElements.define('gem-stream-result', class extends GemServerElement {});
      defineLazy('gem-stream-lazy', () => import('./src/example/elements/stream-lazy'));
      // Wait for the parser to attach declarative shadow roots before upgrading counters.
      const counters = () => import('./src/example/elements/stream-counter');
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', counters);
      else counters();
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'esm',
  splitting: true,
  outdir: 'stream',
  write: false,
  target: 'es2022',
});
for (const file of client.outputFiles) {
  streaming.get(`/${basename(file.path)}`, (ctx) => ctx.body(file.text, 200, { 'Content-Type': 'text/javascript' }));
}
streaming.get('/', (ctx) => {
  const url = ctx.req.url;
  const native = ctx.req.query('native') !== undefined;
  const early = ctx.req.query('early') !== undefined;
  ctx.header('Content-Type', 'text/html; charset=utf-8');
  return streamResponse(ctx, async (response) => {
    const start = performance.now();
    const write = async (chunk: string) => {
      await response.write(chunk);
      for (const [, name] of chunk.matchAll(/elementtiming="(\w+)"/g)) {
        console.log(name, Math.round(performance.now() - start));
      }
    };
    const demo = ctx.req.query('demo') !== undefined;
    const suffix = demo ? '&demo' : '';
    const mode = native ? `?native&early${ctx.req.query('empty') !== undefined ? '&empty' : ''}` : '?';
    const current = !native ? 1 : ctx.req.query('empty') !== undefined ? 2 : 3;
    await write(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Gem · 流式渲染</title>
      <style>
        body { margin: 5vh auto; max-width: 600px; padding: 0 16px; background: #f5f5f1; color: #192f2b; font: 16px system-ui }
        header, nav, section, article { display: flex; align-items: center; justify-content: space-between }
        header, footer { font: bold 14px monospace; letter-spacing: .04em; color: #236d5a }
        h1 { font-size: 26px; margin: 20px 0 6px }
        p { color: #64726f; font-size: 14px; margin: 0 0 20px }
        nav { background: #e4e8e3; padding: 4px; border-radius: 12px }
        a, button { color: inherit; text-decoration: none; font: 600 14px system-ui; cursor: pointer }
        nav a { flex: 1; text-align: center; padding: 10px 0; border-radius: 9px }
        nav a:nth-child(${current}) { background: #154e43; color: white }
        section { margin: 18px 0; font: 14px monospace }
        button { border: 1px solid #c3ceca; background: transparent; border-radius: 20px; padding: 6px 14px }
        article { margin-top: 12px; background: #fff; height: 94px; padding: 0 22px; border-radius: 14px }
        i { width: 35%; height: 16px; border-radius: 6px; background: #e4e8e3 }
        i+i { width: 21%; height: 26px }
        footer { display: block; margin-top: 14px; padding: 14px 0; border-top: 2px solid }
        gem-stream-page, gem-stream-result { display: contents }
        gem-stream-lazy { display: block }
      </style>
      <header>GEM / SSR <a href="${mode}${demo ? '' : '&demo'}">${demo ? '正常速度' : '慢速演示'}</a></header>
      <h1>流式渲染对比</h1>
      <p>慢组件 ${demo ? 2400 : 600} ms　·　快组件 ${demo ? 400 : 100} ms</p>
      <nav>
        <a href="?${demo ? 'demo' : ''}">顺序</a>
        <a hidden href="?native&early&empty${suffix}">空占位</a>
        <a hidden href="?native&early${suffix}">骨架占位</a>
      </nav>
      <section><output>CLS　—</output><a href="">↻ 重播</a></section>
      <script>
        if ('htmlFor' in HTMLTemplateElement.prototype) {
          document.querySelectorAll('nav a').forEach(a => a.hidden = false);
        } else if (${native}) {
          location.replace('/stream');
        }
        if (PerformanceObserver.supportedEntryTypes.includes('element')) {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) console.log(entry.identifier, Math.round(entry.renderTime));
          }).observe({ type: 'element', buffered: true });
        }
        if (PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
          const output = document.querySelector('output');
          let score = 0, sum = 0, start = 0, last = 0;
          output.value = 'CLS　0.000';
          new PerformanceObserver((list) => {
            for (const { hadRecentInput, startTime, value } of list.getEntries()) {
              if (hadRecentInput) continue;
              if (startTime - last >= 1000 || startTime - start >= 5000) {
                start = startTime;
                sum = 0;
              }
              last = startTime;
              sum += value;
              score = Math.max(score, sum);
            }
            output.value = 'CLS　' + score.toFixed(3);
          }).observe({ type: 'layout-shift', buffered: true });
        }
      </script>`);
    const script = '<script async type="module" src="/stream/stdin.js"></script>';
    let hydrate = early;
    for await (const chunk of render(html`<gem-stream-page></gem-stream-page>`, { url, nativeStreaming: native })) {
      await write(chunk);
      if (hydrate) await write(script);
      hydrate = false;
    }
    if (!early) await write(script);
    await write('</body>');
  });
});
