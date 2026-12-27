// Install the DOM shim before Gem initializes.
import '@mantou/gem-ssr';

import test from 'node:test';

import { GemElement, html, template } from '@mantou/gem';

import { type ErrorData, error } from '../error';
import { prerenderPage } from '../handler';
import { createRequestHandler } from '../node';
import { setOutlets } from '../outlet';
import { page } from '../page';
import { getRequestEvent } from '../request';
import { errorRoute, pageRoute } from '../route';
import { createRenderer } from '../server';
import type { Handle, ServerModule } from '../types';

@page('Home')
class HomePage extends GemElement {
  @template()
  #content = () => html`home`;
}

@page<Record<string, string>, ErrorData>({ title: ({ data }) => `Error ${data.status}` })
class ErrorPage extends GemElement {
  data?: ErrorData;

  @template()
  #content = () => html`error ${this.data?.status}`;
}

const home = { tag: 'gemkit-page-index', load: async () => ({ default: HomePage }), server: true };

const serverModules: Record<string, () => Promise<ServerModule>> = {
  [home.tag]: async () => ({
    load: ({ setHeaders }) => {
      setHeaders({ 'cache-control': 'public, max-age=60' });
      return 'home';
    },
  }),
};

const errorPage = errorRoute(
  { tag: 'gemkit-page-error', load: async () => ({ default: ErrorPage }) },
  (params, err) => html`<gemkit-page-error .params=${params} .data=${err}></gemkit-page-error>`,
);
setOutlets({ '': [pageRoute('/', home, () => html`<gemkit-page-index></gemkit-page-index>`), errorPage] }, errorPage);

// Security response headers, direct path-based responses, errors before `resolve()`, modifications to response after `resolve()`
const handle: Handle = async (event, resolve) => {
  event.setHeaders({ 'x-frame-options': 'DENY' });
  if (event.path === '/health') return new Response('ok');
  if (event.url.searchParams.has('blocked')) error(403, 'Blocked');
  if (event.path === '/invalid') return undefined as unknown as Response;
  const response = await resolve();
  response.headers.set('x-status', String(response.status));
  return response;
};

const renderer = createRenderer({
  app: html`<gemkit-outlet></gemkit-outlet>`,
  serverModules,
  endpoints: [
    {
      pattern: '/api/ping',
      load: async () => ({
        GET: () => {
          getRequestEvent().setHeaders({ 'x-api': '1', 'x-override': 'event' });
          return new Response('pong', { headers: { 'x-override': 'response' } });
        },
        POST: ({ setHeaders }) => setHeaders({ 'Set-Cookie': 'a=1' }),
      }),
    },
  ],
  appServerModule: { handle },
});

const documentTemplate = '<!doctype html><html><head><title></title></head><body><!--gemkit-body--></body></html>';

const handler = createRequestHandler(renderer, documentTemplate);
const request = (path: string, init?: RequestInit) => handler(new Request(`http://localhost${path}`, init));

test('handle: allows response changes after `resolve()` and preserves headers from `setHeaders`', async ({
  assert,
}) => {
  const page = await request('/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /home/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal(page.headers.get('x-status'), '200');
  assert.equal(page.headers.get('cache-control'), 'public, max-age=60', 'Set in `load`');
  const data = await request('/__data.json');
  assert.deepEqual(await data.json(), { data: { [home.tag]: 'home' } });
  assert.equal(data.headers.get('x-frame-options'), 'DENY');
  assert.equal(data.headers.get('cache-control'), 'public, max-age=60');
  const missing = await request('/missing');
  assert.equal(missing.headers.get('x-status'), '404');
});

test('handle: returns a response without calling `resolve()`', async ({ assert }) => {
  const res = await request('/health');
  assert.equal(await res.text(), 'ok');
});

test('handle: formats errors before `resolve()` according to the request type', async ({ assert }) => {
  const page = await request('/?blocked');
  assert.equal(page.status, 403);
  assert.match(await page.text(), /error .*403/s);
  assert.equal(page.headers.get('x-frame-options'), 'DENY', 'Response headers set before error occurred');
  assert.equal(page.headers.get('x-status'), null);
});

test('handle: requires a `Response` return value', async ({ assert }) => {
  await assert.rejects(request('/invalid'), /`handle` must return a `Response`/);
});

test('setHeaders: respects API response headers and rejects cookies', async ({ assert }) => {
  const res = await request('/api/ping');
  assert.equal(await res.text(), 'pong');
  assert.equal(res.headers.get('x-api'), '1');
  assert.equal(res.headers.get('x-override'), 'response');
  assert.equal(res.headers.get('x-status'), '200');
  const cookie = await request('/api/ping', { method: 'POST' });
  assert.equal(cookie.status, 500);
});

test('prerenderPage: runs `handle` and omits response headers from generated files', async ({ assert }) => {
  const result = await prerenderPage(renderer, documentTemplate, '/');
  assert.match(result!.files.get('/index.html')!, /home/);
  assert.equal(await prerenderPage(renderer, documentTemplate, '/?blocked'), undefined, 'Failure before `resolve()`');
});
