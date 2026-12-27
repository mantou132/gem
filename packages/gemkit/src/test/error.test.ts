// Install the DOM shim before Gem initializes.
import '@mantou/gem-ssr';

import test from 'node:test';

import { GemElement, html, template } from '@mantou/gem';

import { fetchData } from '../cache';
import { type ErrorData, error, HttpError } from '../error';
import { prerenderPage } from '../handler';
import { createRequestHandler } from '../node';
import { setOutlets } from '../outlet';
import { layout, page } from '../page';
import { errorRoute, layoutRoute, pageRoute } from '../route';
import { createRenderer } from '../server';
import type { ServerModule } from '../types';

@layout({ meta: { description: 'Site description', 'og:site_name': 'Site' } })
class RootLayout extends GemElement {
  @template()
  #content = () => html`<nav>nav</nav><gemkit-outlet></gemkit-outlet>`;
}

@page<Record<string, string>, { summary: string }>({
  title: 'Home',
  meta: ({ data }) => ({ description: data.summary, 'og:image': undefined }),
})
class HomePage extends GemElement {
  @template()
  #content = () => html`home`;
}

@page({ title: 'Crash', meta: { description: 'Crash description' } })
class CrashPage extends GemElement {
  @template()
  #content = () => html`crash`;
}

@page('Form')
class FormPage extends GemElement {
  @template()
  #content = () => html`<form method="post" action="?/save"></form>`;
}

@page('Guarded')
class GuardedPage extends GemElement {
  @template()
  #content = () => html`guarded`;
}

@layout()
class PrivateLayout extends GemElement {
  @template()
  #content = () => html`<gemkit-outlet></gemkit-outlet>`;
}

@page('Doc')
class DocPage extends GemElement {
  @template()
  #content = () => html`doc`;
}

@page<Record<string, string>, ErrorData>({
  title: ({ data }) => `Error ${data.status}`,
  meta: ({ data }) => ({ 'og:title': data.message }),
})
class ErrorPage extends GemElement {
  data: ErrorData;

  @template()
  #content = () => html`<p>error ${this.data.status} ${this.data.message}</p>`;
}

const root = { tag: 'gemkit-layout-root', load: async () => ({ default: RootLayout }) };
const home = { tag: 'gemkit-page-index', load: async () => ({ default: HomePage }), server: true };
const crash = { tag: 'gemkit-page-crash', load: async () => ({ default: CrashPage }), server: true };
const form = { tag: 'gemkit-page-form', load: async () => ({ default: FormPage }), server: true };
const guarded = { tag: 'gemkit-page-guarded', load: async () => ({ default: GuardedPage }), server: true };
const privateLayout = { tag: 'gemkit-layout-private', load: async () => ({ default: PrivateLayout }), server: true };
const doc = { tag: 'gemkit-page-private-doc', load: async () => ({ default: DocPage }), server: true };

const serverModules: Record<string, () => Promise<ServerModule>> = {
  [home.tag]: async () => ({ load: () => ({ summary: 'Home "summary" <b>' }) }),
  [crash.tag]: async () => ({
    load: () => {
      throw new Error('db down');
    },
  }),
  [form.tag]: async () => ({
    actions: {
      save: ({ cookies }) => {
        cookies.set('draft', '1');
        error(422, 'Invalid');
      },
    },
  }),
  [guarded.tag]: async () => ({ load: () => 'guarded data' }),
  [privateLayout.tag]: async () => ({ load: () => error(403, 'Forbidden') }),
  [doc.tag]: async () => ({ load: () => 'doc data' }),
};

// Just like the generated `routes.ts`
const errorPage = errorRoute(
  { tag: 'gemkit-page-error', load: async () => ({ default: ErrorPage }) },
  (params, err) => html`<gemkit-page-error .params=${params} .data=${err}></gemkit-page-error>`,
);
setOutlets(
  {
    '': [layoutRoute(root, () => html`<gemkit-layout-root></gemkit-layout-root>`)('*')],
    [root.tag]: [
      pageRoute('/crash', crash, () => html`<gemkit-page-crash></gemkit-page-crash>`),
      pageRoute('/form', form, () => html`<gemkit-page-form></gemkit-page-form>`),
      pageRoute('/guarded', guarded, () => html`<gemkit-page-guarded></gemkit-page-guarded>`),
      layoutRoute(privateLayout, () => html`<gemkit-layout-private></gemkit-layout-private>`)('/private/*'),
      pageRoute('/', home, () => html`<gemkit-page-index></gemkit-page-index>`),
      errorPage,
    ],
    [privateLayout.tag]: [
      pageRoute('/private/doc', doc, () => html`<gemkit-page-private-doc></gemkit-page-private-doc>`),
      errorPage,
    ],
  },
  errorPage,
);

const handledErrors: unknown[] = [];

const renderer = createRenderer({
  app: html`<gemkit-outlet></gemkit-outlet>`,
  serverModules,
  appServerModule: {
    handle: ({ path }, resolve) => {
      if (path === '/guarded') error(401, 'Unauthorized');
      return resolve();
    },
    handleError: (err) => handledErrors.push(err),
  },
});

const documentTemplate =
  '<!doctype html><html><head><meta charset="utf-8"><title></title></head><body><!--gemkit-body--></body></html>';

const request = (path: string, init?: RequestInit) => new Request(`http://localhost${path}`, init);

async function renderPage(input: Request | string) {
  const response = await renderer.renderDocument(documentTemplate, input);
  return { status: response.status, html: await response.text() };
}

const getHead = (html: string) => html.slice(html.indexOf('<head>'), html.indexOf('</head>'));

test('meta: lets page metadata override layout entries by key', async ({ assert }) => {
  const { html } = await renderPage('/');
  assert.equal(
    getHead(html),
    '<head><meta charset="utf-8"><title>Home</title>' +
      '<meta name="description" content="Home &quot;summary&quot; &lt;b>">' +
      '<meta property="og:site_name" content="Site">',
  );
});

test('error: replaces the failing layout and preserves its ancestors', async ({ assert }) => {
  const { status, html } = await renderPage('/private/doc');
  assert.equal(status, 403);
  assert.match(html, /<title>Error 403<\/title>/);
  assert.match(html, /<nav>nav<\/nav>/);
  assert.doesNotMatch(html, /<gemkit-layout-private|>doc</);
  assert.match(html, /<gemkit-page-error ssr-props=""[^>]*>.*error .*403.*Forbidden.*<\/gemkit-page-error>/s);
  // Render error page directly during hydration
  assert.match(html, /"error":\{"tag":"gemkit-layout-private","status":403,"message":"Forbidden"\}/);
  // Merge of error page meta and upper-level layout
  assert.match(
    getHead(html),
    /<meta name="description" content="Site description"><meta property="og:site_name" content="Site"><meta property="og:title" content="Forbidden">/,
  );
});

test('error: reports unexpected errors to `handleError`, returns 500, and hides details in production', async ({
  assert,
}) => {
  handledErrors.length = 0;
  const { status, html } = await renderPage(request('/crash'));
  assert.equal(status, 500);
  assert.match(html, /error .*500.*db down/s);
  assert.deepEqual(
    handledErrors.map((err) => (err as Error).message),
    ['db down'],
  );
  // The meta on the error page is no longer used.
  assert.doesNotMatch(html, /Crash description/);

  const { NODE_ENV } = process.env;
  process.env.NODE_ENV = 'production';
  try {
    const result = await renderPage(request('/crash'));
    assert.match(result.html, /error .*500.*Internal Error/s);
    assert.doesNotMatch(result.html, /db down/);
  } finally {
    process.env.NODE_ENV = NODE_ENV;
  }
});

test('error: fails the build on unexpected prerendering errors', async ({ assert }) => {
  await assert.rejects(renderPage('/crash'), /db down/);
});

test('error: renders a 404 page for unmatched routes', async ({ assert }) => {
  const { status, html } = await renderPage('/a/b');
  assert.equal(status, 404);
  assert.match(html, /error .*404.*Not Found/s);
  assert.match(html, /<nav>nav<\/nav>/);
});

test('error: renders `handle` failures at the first route with a server module', async ({ assert }) => {
  const { status, html } = await renderPage(request('/guarded'));
  assert.equal(status, 401);
  assert.match(html, /<nav>nav<\/nav>/);
  assert.match(html, /error .*401.*Unauthorized/s);
  assert.doesNotMatch(html, />guarded</);
  const data = await renderer.loadData(request('/guarded/__data.json'));
  assert.deepEqual(await data.json(), { data: {}, error: { tag: guarded.tag, status: 401, message: 'Unauthorized' } });
  assert.equal(await prerenderPage(renderer, documentTemplate, '/guarded'), undefined);
});

test('loadData: identifies the failing route and preserves data from other routes', async ({ assert }) => {
  const response = await renderer.loadData(request('/private/doc/__data.json'));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    data: { [doc.tag]: 'doc data' },
    error: { tag: privateLayout.tag, status: 403, message: 'Forbidden' },
  });
});

test('runAction: returns action errors and renders an error page without JavaScript', async ({ assert }) => {
  const submit = (accept?: string) =>
    request('/form?/save', {
      method: 'POST',
      headers: { origin: 'http://localhost', ...(accept && { accept }) },
      body: new FormData(),
    });
  const handler = createRequestHandler(renderer, documentTemplate);
  const json = await handler(submit('application/json'));
  assert.equal(json.status, 200);
  assert.deepEqual(await json.json(), { type: 'error', error: { tag: form.tag, status: 422, message: 'Invalid' } });

  const res = await handler(submit());
  assert.equal(res.status, 422);
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.match(res.headers.get('set-cookie') || '', /draft=1/);
  assert.match(await res.text(), /error .*422.*Invalid/s);
});

test('fetchData: reports missing data files as 404 errors', async ({ assert, mock }) => {
  mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  await assert.rejects(fetchData('/a/__data.json', '/a'), (err) => err instanceof HttpError && err.status === 404);
  mock.method(globalThis, 'fetch', async () => new Response(null, { status: 500 }));
  await assert.rejects(fetchData('/a/__data.json', '/a'), /failed to load data of `\/a`/);
});
