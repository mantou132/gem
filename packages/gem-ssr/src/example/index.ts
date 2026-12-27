import '../lib/shim';

import { serve } from '@hono/node-server';
import { html, type TemplateResult } from '@mantou/gem/lib/lit-html';
import { build } from 'esbuild';
import { type Context, Hono } from 'hono';
import { stream } from 'hono/streaming';

import { render, runInRequest } from '..';
import { headerStore } from './stores';
import { streaming } from './stream';

import './elements/app';
import './elements/card';

const app = new Hono();
app.route('/stream', streaming);

async function* renderPage(ctx: Context, template: TemplateResult, scripts: string[]) {
  yield `<!doctype html><html><head><meta charset="utf-8"></head><body>`;
  const title = `Header (rendered at ${new Date().toLocaleTimeString()})`;
  // Updated stores in the request are rendered on the page. Stores created on the client are restored upon creation.
  yield* runInRequest(() => {
    headerStore({ title });
    return render(template, { url: ctx.req.url });
  });
  for (const script of scripts) {
    yield script.startsWith('<script') ? script : `<script src="${script}"></script>`;
  }
  yield `</body></html>`;
}

async function buildJS(ctx: Context, elementPath: string) {
  await new Promise((res) => setTimeout(res, 1000));
  const result = await build({
    stdin: {
      contents: `
          ${ctx.req.header('Referer')?.includes('spa') ? '//' : ''} import './src/client/index.ts';
          import '${elementPath}';
        `,
      resolveDir: process.cwd(),
      sourcefile: 'virtual.ts',
    },
    bundle: true,
    write: false,
    target: 'es2022',
  });
  return ctx.text(result.outputFiles[0].text);
}

app.get('/simple', (ctx) => {
  ctx.header('Content-Type', 'text/html');
  return stream(ctx, async (resStream) => {
    const template = html`
      <gem-ssr-card header=${'Card 1'}>
        Nulla deserunt labore amet occaecat ad officia. Proident mollit elit nostrud nostrud nulla pariatur mollit
        cillum pariatur commodo sunt enim. Dolor exercitation duis magna nisi excepteur proident exercitation mollit.
        Amet cillum excepteur nulla ipsum incididunt.
      </gem-ssr-card>
    `;
    const scripts = [
      `<script>console.log('Hydration before:', document.querySelector('gem-ssr-card').shadowRoot.querySelector('.header'))</script>`,
      '/card.js',
    ];
    await resStream.pipe((ReadableStream as any).from(renderPage(ctx, template, scripts)));
  });
});

app.get('/card.js', (ctx) => buildJS(ctx, './src/example/elements/card.ts'));
app.get('/dist.js', (ctx) => buildJS(ctx, './src/example/elements/app.ts'));

app.get('*', (ctx) => {
  ctx.header('Content-Type', 'text/html');
  return stream(ctx, async (resStream) => {
    await resStream.pipe(
      (ReadableStream as any).from(
        renderPage(ctx, html`<gem-ssr-app></gem-ssr-app>`, [
          `<script>console.log('Hydration before:', document.querySelector('gem-ssr-card').shadowRoot.querySelector('.header'))</script>`,
          '/dist.js',
        ]),
      ),
    );
  });
});

const port = Number(process.env.PORT) || 3000;
serve({ fetch: app.fetch, port }).on('listening', () => {
  console.log(`listening http://localhost:${port}/`);
});
