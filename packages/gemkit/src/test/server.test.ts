// Install the DOM shim before Gem initializes.
import '@mantou/gem-ssr';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  attribute,
  connectStore,
  createState,
  customElement,
  GemElement,
  history,
  html,
  mounted,
  type TemplateResult,
  template,
} from '@mantou/gem';
import { I18n } from '@mantou/gem/helper/i18n';
import { runInRequest } from '@mantou/gem-ssr';
import { getServerElementKey } from '@mantou/gem-ssr/decorators';

import { createHandler as createCloudflareHandler } from '../adapters/cloudflare/runtime';
import { CLIENT_HEADER, DATA_SCRIPT_ID, REDIRECT_HEADER } from '../constants';
import { ActionFailure, type ErrorData, error, fail, localizeLocation, notFound, redirect } from '../error';
import { createFetchHandler, prerenderPage } from '../handler';
import { server, ssr, stream } from '../index';
import { type ActionResultOf, actionStore, formActions } from '../navigation';
import { createFsStore, createRequestHandler } from '../node';
import { setOutlets } from '../outlet';
import { type Params, page } from '../page';
import { action, endpoint, formDataToObject, getRequestEvent, json, revalidatePath } from '../request';
import { errorRoute, pageRoute } from '../route';
import { createRenderer } from '../server';
import type { EndpointModule, ServerModule, StandardSchemaV1 } from '../types';

declare module '../types' {
  interface Locals {
    user?: string;
  }
}

@customElement('app-server-note')
@server()
@stream()
class ServerNoteElement extends GemElement {
  @attribute text: string;

  #state = createState({ ready: false });

  @ssr()
  #load = async () => this.#state({ ready: true });

  @template()
  #content = () => (this.#state.ready ? html`<p>note: ${this.text}</p>` : html`<p>Loading note</p>`);
}

@customElement('app-server-user')
@server()
class ServerUserElement extends GemElement {
  @template()
  #content = () => html`<p>user: ${getRequestEvent().locals.user}</p>`;
}

@page('Home')
class HomePage extends GemElement {
  @template()
  #content = () => html`<h1>home</h1><app-server-note text="hi"></app-server-note>`;
}

@page({ title: ({ params }) => `Post ${params.id}` })
class PostPage extends GemElement {
  data: { id: string; text: string; url: string };

  @template()
  #content = () => html`<p>${this.data.text}</p>`;
}

@page()
class TagPage extends GemElement {
  @template()
  #content = () => html`tag`;
}

@page<{ slug: string }>({ title: ({ params }) => `Docs ${params.slug}` })
class DocsPage extends GemElement {
  @template()
  #content = () => html`docs`;
}

@page('Slow')
class SlowPage extends GemElement {
  #state = createState({ text: 'loading' });

  @ssr()
  @mounted()
  #load = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    this.#state({ text: 'slow content' });
  };

  @template()
  #content = () => html`<p>${this.#state.text}</p>`;
}

@page('Me')
class MePage extends GemElement {
  data: { token?: string };

  @template()
  #content = () => html`<p>token: ${this.data.token}</p>`;
}

const { login: loginForm } = formActions<{ login: () => Promise<ActionFailure<{ error: string }> | null> }>();

@page('Sign in')
@connectStore(actionStore)
class LoginPage extends GemElement {
  @template()
  #content = () =>
    html`<form ${loginForm()}></form>${loginForm.result?.type === 'failure' ? `error: ${loginForm.result.data.error}` : ''}<p>query: ${history.getParams().query.toString()}</p>`;
}

@page<Params, ErrorData>({ title: ({ data }) => data.message })
class ErrorPage extends GemElement {
  data: ErrorData;

  @template()
  #content = () => html`${this.data.status}: ${this.data.message}`;
}

// Page tag name and module name match those in the generated `routes.ts`.
type PageEntry = {
  pattern: string;
  rest?: string;
  tag: string;
  load: () => Promise<{ default: CustomElementConstructor }>;
};

const pages: PageEntry[] = [
  { pattern: '/slow', tag: 'gemkit-page-slow', load: async () => ({ default: SlowPage }) },
  { pattern: '/posts/:id', tag: 'gemkit-page-post', load: async () => ({ default: PostPage }) },
  { pattern: '/tags/:tag', tag: 'gemkit-page-tag', load: async () => ({ default: TagPage }) },
  { pattern: '/me', tag: 'gemkit-page-me', load: async () => ({ default: MePage }) },
  { pattern: '/login', tag: 'gemkit-page-login', load: async () => ({ default: LoginPage }) },
  { pattern: '/docs/*', rest: 'slug', tag: 'gemkit-page-docs', load: async () => ({ default: DocsPage }) },
  { pattern: '/', tag: 'gemkit-page-index', load: async () => ({ default: HomePage }) },
];

// Different on each render, used to determine if caching is employed.
let tagVersion = 0;

const serverModules: Record<string, () => Promise<ServerModule>> = {
  'gemkit-page-post': async () => ({
    load: ({ params, url }) => {
      if (params.id === 'missing') notFound();
      return { id: params.id, text: '</script><b>', url: url.pathname };
    },
    paths: () => [{ id: '1' }, { id: '2' }],
  }),
  'gemkit-page-me': async () => ({
    prerender: false,
    load: ({ cookies }) => {
      const token = cookies.get('token');
      if (!token) redirect(302, '/login');
      cookies.set('seen', '1');
      return { token };
    },
    actions: {
      login: async ({ request, cookies }) => {
        const form = await request.formData();
        const token = form.get('token');
        if (!token) return { error: 'required' };
        cookies.set('token', String(token));
        redirect(303, '/me');
      },
    },
  }),
  // Only `actions`, no `load`
  'gemkit-page-login': async () => ({
    actions: {
      login: async ({ request }) => {
        if (!(await request.formData()).get('name')) return fail(400, { error: 'required' });
        return null;
      },
      check: action(countSchema, () => null),
    },
  }),
  'gemkit-page-docs': async () => ({ load: ({ params }) => params, paths: () => [{ slug: 'a/b' }] }),
  'gemkit-page-tag': async () => ({
    paths: () => [{ tag: 'a' }, { tag: 'b c' }],
    revalidate: 60,
    load: ({ params }) => {
      if (params.tag === 'missing') notFound();
      return { tag: params.tag, version: ++tagVersion };
    },
  }),
};

// Similar to the generated `routes.ts`, the template uses static tag names.
const [slow, post, tag, me, login, docs, index] = pages;
const route = ({ pattern, rest, tag, load }: PageEntry, render: (params: Params, data: any) => TemplateResult) =>
  pageRoute(pattern, { tag, load, rest, server: tag in serverModules }, render);

const errorPage = errorRoute(
  { tag: 'gemkit-page-error', load: async () => ({ default: ErrorPage }) },
  (_, error) => html`<gemkit-page-error .data=${error}></gemkit-page-error>`,
);
setOutlets(
  {
    '': [
      route(slow, () => html`<gemkit-page-slow></gemkit-page-slow>`),
      route(post, (p, d) => html`<gemkit-page-post .params=${p} .data=${d}></gemkit-page-post>`),
      route(tag, (p) => html`<gemkit-page-tag .params=${p}></gemkit-page-tag>`),
      route(me, (_, d) => html`<gemkit-page-me .data=${d}></gemkit-page-me>`),
      route(login, () => html`<gemkit-page-login></gemkit-page-login>`),
      route(docs, () => html`<gemkit-page-docs></gemkit-page-docs>`),
      route(index, () => html`<gemkit-page-index></gemkit-page-index>`),
      errorPage,
    ],
  },
  errorPage,
);

const likes: Record<string, number> = {};

const likesEndpoint: EndpointModule = {
  GET: ({ params }) => ({ likes: likes[params.slug] || 0 }),
  POST: async ({ params, request, cookies }) => {
    const { count = 1 }: { count?: number } = await request.json();
    if (params.slug === 'locked') error(403, 'Locked');
    cookies.set('liked', params.slug);
    likes[params.slug] = (likes[params.slug] || 0) + count;
    return Response.json({ likes: likes[params.slug] }, { status: 201 });
  },
};

const loginEndpoint: EndpointModule = {
  POST: ({ cookies }, { token }: { token: string }) => {
    cookies.set('token', token);
    redirect(303, '/me');
  },
};

// Minimal Standard Schema implementation: convert `count` to a number
const countSchema: StandardSchemaV1<{ count: string | number }, { count: number }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value) => {
      const count = Number((value as { count?: unknown })?.count);
      return Number.isInteger(count) ? { value: { count } } : { issues: [{ message: 'Invalid', path: ['count'] }] };
    },
  },
};

const renderer = createRenderer({
  nativeStreaming: true,
  app: html`<gemkit-outlet></gemkit-outlet>`,
  serverModules,
  endpoints: [
    { pattern: '/api/likes/:slug', load: async () => likesEndpoint },
    { pattern: '/admin/api', load: async () => ({ GET: () => getRequestEvent().locals.user }) },
    { pattern: '/old', load: async () => ({ GET: () => redirect(301, '/new') }) },
    { pattern: '/echo', load: async () => ({ GET: (_, input) => input, PUT: (_, input) => ({ input }) }) },
    { pattern: '/api/login', load: async () => loginEndpoint },
    { pattern: '/files/*', rest: 'path', load: async () => ({ GET: ({ params }) => params }) },
    {
      pattern: '/count',
      load: async () => ({
        GET: endpoint(countSchema, (_, { count }) => ({ double: count * 2 })),
        POST: endpoint(countSchema, (_, { count }) =>
          json({ double: count * 2 }, { status: 201, headers: { 'x-count': String(count) } }),
        ),
      }),
    },
  ],
  appServerModule: {
    // Read `cookies` only when needed; once read, the response cannot be shared-cached or prerendered.
    handle: (event, resolve) => {
      if (event.path.startsWith('/admin')) {
        event.locals.user = event.cookies.get('user');
        if (!event.locals.user) redirect(302, '/login');
      }
      return resolve();
    },
  },
  i18n: new I18n({ resources: { en: {}, zh: {} }, fallbackLanguage: 'en' }),
  languages: ['en', 'zh'],
  defaultLanguage: 'en',
  routeChunks: {
    'gemkit-page-post': ['/static/js/async/post.js', '/static/css/async/post.css'],
    'gemkit-page-error': ['/static/js/async/error.js'],
  },
  title: 'Site',
  titleTemplate: '%s | Site',
});

const documentTemplate =
  '<!doctype html><html lang="en"><head><title>Gemkit</title></head><body><!--gemkit-body--></body></html>';

async function renderPage(url: string) {
  const { status, body } = await renderer.renderDocument(documentTemplate, url);
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  for await (const chunk of body!) chunks.push(decoder.decode(chunk));
  return { status, chunks, html: chunks.join('') };
}

test('renderDocument: renders the page and its title', async ({ assert }) => {
  const { status, html } = await renderPage('/');
  assert.equal(status, 200);
  assert.match(html, /<title>Home \| Site<\/title>/);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<h1>.*home<\/h1>/);
  // Pages without `load` do not output data
  assert.doesNotMatch(html, new RegExp(`id="${DATA_SCRIPT_ID}"`));
});

test('renderDocument: adds a missing title and appends the page to the body', async ({ assert }) => {
  const template = '<html><head><meta charset="utf-8"></head><body><header>Site</header></body></html>';
  const html = await (await renderer.renderDocument(template, '/')).text();
  assert.match(html, /<meta charset="utf-8"><title>Home \| Site<\/title>/);
  assert.match(html, /<header>Site<\/header>.*<h1>.*home<\/h1>.*<\/body><\/html>$/s);
});

test('renderDocument: an explicit marker takes precedence over the end of the body', async ({ assert }) => {
  const template = documentTemplate.replace('</body>', '<footer>Site</footer></body>');
  const html = await (await renderer.renderDocument(template, '/')).text();
  assert.match(html, /<h1>.*home<\/h1>.*<footer>Site<\/footer><\/body>/s);
  assert.doesNotMatch(html, /<!--gemkit-body-->/);
});

test('renderDocument: uses the declared catch-all parameter name from `[...rest]`', async ({ assert }) => {
  const { html } = await renderPage('/docs/a/b');
  assert.match(html, /<title>Docs a\/b \| Site<\/title>/);
  assert.match(html, /"gemkit-page-docs":\{"slug":"a\/b"\}/);
  const res = await renderer.runEndpoint(request('/files/a/b'));
  assert.deepEqual(await res.json(), { path: 'a/b' });
});

test('renderDocument: returns 404 for unmatched paths', async ({ assert }) => {
  const { status, html } = await renderPage('/a/b');
  assert.equal(status, 404);
  assert.match(html, /<title>Not Found \| Site<\/title>/);
  assert.match(html, />404<.*Not Found/);
});

test('renderDocument: preloads chunks for the rendered layouts and page', async ({ assert }) => {
  const { html } = await renderPage('/posts/1');
  assert.match(html, /<link rel="preload" as="script" href="\/static\/js\/async\/post.js">/);
  assert.match(html, /<link rel="preload" as="style" href="\/static\/css\/async\/post.css">/);
  assert.doesNotMatch(html, /error\.js/);
  // Render an error page when `load` fails, and the client will also load the page module.
  assert.match((await renderPage('/posts/missing')).html, /post\.js.*error\.js/);
  // 404 Page
  assert.doesNotMatch((await renderPage('/a/b')).html, /post\.js/);
});

test('renderDocument: sets `<html lang>` for non-default languages', async ({ assert }) => {
  const { status, html } = await renderPage('/zh/posts/1');
  assert.equal(status, 200);
  assert.match(html, /<html lang="zh">/);
  assert.match(html, /<title>Post 1 \| Site<\/title>/);
});

test('renderDocument: embeds page data and escapes `</script>`', async ({ assert }) => {
  const { html } = await renderPage('/posts/1?q=1');
  const [, json = ''] =
    html.match(new RegExp(`<script type="application/json" id="${DATA_SCRIPT_ID}">(.*?)</script>`)) || [];
  assert.doesNotMatch(json, /</);
  assert.deepEqual(JSON.parse(json), {
    path: '/posts/1',
    data: { 'gemkit-page-post': { id: '1', text: '</script><b>', url: '/posts/1' } },
  });
  // The page content has escaped `<`.
  assert.match(html, /<p>.*&lt;\/script&gt;&lt;b&gt;<\/p>/);
});

test('native streaming: the default handler uses the renderer setting only for live pages', async ({ assert }) => {
  const handler = createFetchHandler(renderer, documentTemplate);
  const res = await handler(request('/'));
  assert.equal(res.status, 200);
  assert.match(
    await res.text(),
    /<title>Home .*<\?start name="gem-0">.*Loading note.*<template for="gem-0">.*note: .*hi/s,
  );
  const ordered = await renderer.renderDocument(documentTemplate, request('/'), { nativeStreaming: false });
  assert.doesNotMatch(await ordered.text(), /<\?start|<template for/);
  const prerendered = await renderer.renderDocument(documentTemplate, '/');
  assert.doesNotMatch(await prerendered.text(), /<\?start|<template for/);
  const redirected = await handler(request('/me'));
  assert.equal(redirected.status, 302);
  assert.equal(redirected.headers.get('location'), '/login');
});

test('renderDocument: writes the document head before streaming asynchronous content', async ({ assert }) => {
  const { status, chunks, html } = await renderPage('/slow');
  assert.equal(status, 200);
  assert.equal(chunks.length > 1, true);
  assert.match(chunks[0], /<title>Slow \| Site<\/title>/);
  assert.doesNotMatch(chunks[0], /slow content/);
  assert.match(html, /slow content/);
  assert.match(html, /<\/body><\/html>$/);
});

// Exactly as received by the client, after JSON serialization
const loadData = async (input: Request | string) => {
  const response = await renderer.loadData(input);
  return { status: response.status, body: await response.json() };
};

test('loadData: returns server data', async ({ assert }) => {
  assert.deepEqual(await loadData('/posts/2/__data.json'), {
    status: 200,
    body: { data: { 'gemkit-page-post': { id: '2', text: '</script><b>', url: '/posts/2' } } },
  });
  // `url` contains a language prefix
  assert.deepEqual(await loadData('/zh/posts/2/__data.json'), {
    status: 200,
    body: { data: { 'gemkit-page-post': { id: '2', text: '</script><b>', url: '/zh/posts/2' } } },
  });
});

test('loadData: returns empty data when the server module has no `load` export', async ({ assert }) => {
  assert.deepEqual(await loadData('/login/__data.json'), { status: 200, body: { data: {} } });
});

test('loadData: returns 404 for pages without a server module', async ({ assert }) => {
  assert.deepEqual(await loadData('/__data.json'), { status: 404, body: null });
  assert.deepEqual(await loadData('/a/b/__data.json'), { status: 404, body: null });
});

const request = (url: string, init?: RequestInit) => new Request(new URL(url, 'http://localhost'), init);

test('renderDocument: allows `load` to read and set cookies', async ({ assert }) => {
  const response = await renderer.renderDocument(
    documentTemplate,
    request('/me', { headers: { cookie: 'token=a%3Bb' } }),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(response.headers.getSetCookie(), ['seen=1; Path=/; HttpOnly; SameSite=Lax']);
  assert.match(await response.text(), /token: .*a;b/);
});

test('renderDocument: handles redirects from `load`', async ({ assert }) => {
  const response = await renderer.renderDocument(documentTemplate, request('/me'));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/login');
  assert.equal(response.body, null);
});

test('loadData: returns only the redirect URL when `load` redirects', async ({ assert }) => {
  assert.deepEqual(await loadData(request('/me/__data.json')), { status: 200, body: { redirect: '/login' } });
});

test('runAction: returns the action result or a redirect', async ({ assert }) => {
  const post = (url: string, token?: string) => {
    const body = new FormData();
    if (token) body.set('token', token);
    return renderer.runAction(
      documentTemplate,
      request(url, { method: 'POST', body, headers: { accept: 'application/json' } }),
    );
  };
  const failed = await post('/me?/login');
  assert.deepEqual(await failed.json(), { type: 'success', status: 200, data: { error: 'required' } });
  const success = await post('/me?/login', 'x');
  assert.deepEqual(await success.json(), { type: 'redirect', location: '/me' });
  assert.deepEqual(success.headers.getSetCookie(), ['token=x; Path=/; HttpOnly; SameSite=Lax']);
  // Invalid action
  assert.equal((await post('/me?/logout')).status, 404);
  assert.equal((await post('/me?/constructor')).status, 404);
  assert.equal((await post('/posts/1?/login')).status, 404);
});

test('createRequestHandler: handles form submissions', async ({ assert }) => {
  const handler = createRequestHandler(renderer, documentTemplate);
  const body = new URLSearchParams({ token: 'x' });
  // Native form submission redirect
  const res = await handler(request('/me?/login', { method: 'POST', body }));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/me');
  // Go back to current page when no redirect occurs
  const back = await handler(request('/me?/login', { method: 'POST', body: new URLSearchParams() }));
  assert.equal(back.headers.get('location'), '/me');
  // The platform encodes `?/login` as `?%2Flogin`
  assert.equal((await handler(request('/me?%2Flogin', { method: 'POST', body }))).status, 303);
  // `submitAction` submits
  const json = await handler(request('/me?/login', { method: 'POST', body, headers: { accept: 'application/json' } }));
  assert.deepEqual(await json.json(), { type: 'redirect', location: '/me' });
  assert.equal(json.headers.get('set-cookie'), 'token=x; Path=/; HttpOnly; SameSite=Lax');
});

test('fail: rerenders the current page with the failure status and stores the result in `actionStore`', async ({
  assert,
}) => {
  const handler = createRequestHandler(renderer, documentTemplate);
  const res = await handler(request('/login?/login&next=1', { method: 'POST', body: new URLSearchParams() }));
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.equal(html.includes('error: required'), true, 'Page shows error without JavaScript');
  assert.match(
    html,
    /query: (<!--[^>]*-->)?\?next=1</,
    'The render address retains other query parameters but does not include the action name',
  );
  assert.match(html, /action="\?\/login&(amp;)?next=1"/, 'Retain query parameters in the form submission URL');
  assert.equal(html.includes('gemkit-action'), true);
  // Redirect back to the page on success, preserving all other query parameters.
  const ok = await handler(
    request('/login?/login&next=1', { method: 'POST', body: new URLSearchParams({ name: 'a' }) }),
  );
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get('location'), '/login?next=1');
});

test('fail: returns failures to `submitAction` with multiple Accept values', async ({ assert }) => {
  const res = await renderer.runAction(
    documentTemplate,
    request('/login?/login', { method: 'POST', body: new FormData(), headers: { accept: 'application/json, */*' } }),
  );
  assert.deepEqual(await res.json(), { type: 'failure', status: 400, data: { error: 'required' } });
});

test('endpoint: returns the redirect URL to `$gemkit/api` callers', async ({ assert }) => {
  const login = (headers: Record<string, string>) =>
    renderer.runEndpoint(
      request('/api/login', {
        method: 'POST',
        body: JSON.stringify({ token: 'x' }),
        headers: { 'content-type': 'application/json', ...headers },
      }),
    );
  const res = await login({ [CLIENT_HEADER]: '1' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get(REDIRECT_HEADER), '/me');
  assert.equal(res.headers.get('location'), null);
  assert.deepEqual(res.headers.getSetCookie(), ['token=x; Path=/; HttpOnly; SameSite=Lax']);
  // Other requests normally redirect upon response.
  const other = await login({});
  assert.equal(other.status, 303);
  assert.equal(other.headers.get('location'), '/me');
  // Redirect from `handle`
  const denied = await renderer.runEndpoint(request('/admin/api', { headers: { [CLIENT_HEADER]: '1' } }));
  assert.equal(denied.headers.get(REDIRECT_HEADER), '/login');
});

test('formDataToObject: groups repeated fields and always treats `name[]` as an array', ({ assert }) => {
  const form = new FormData();
  form.append('name', 'a');
  form.append('tags', 'x');
  form.append('tags', 'y');
  form.append('ids[]', '1');
  const file = new File(['hi'], 'a.txt');
  form.append('file', file);
  assert.deepEqual(formDataToObject(form), { name: 'a', tags: ['x', 'y'], ids: ['1'], file });
});

test('action: returns `fail(400, { issues })` when form data fails schema validation', async ({ assert }) => {
  const double = action(countSchema, (_, { count }) => ({ double: count * 2 }));
  const submit = (count: string) => {
    const body = new FormData();
    body.set('count', count);
    const request = new Request('http://localhost/?/double', { method: 'POST', body });
    return double({ request } as Parameters<typeof double>[0]);
  };
  // The form value is a string, converted by schema
  assert.deepEqual(await submit('2'), { double: 4 });
  const failed = await submit('x');
  if (!(failed instanceof ActionFailure)) throw new Error('not a failure');
  assert.equal(failed.status, 400);
  assert.deepEqual(failed.data, { issues: [{ message: 'Invalid', path: ['count'] }] });

  // The result type includes failed `issues`
  const result: Awaited<ReturnType<typeof double>> = failed;
  const data: ActionResultOf<typeof double> = { type: 'success', status: 200, data: { double: 1 } };
  const issues: ActionResultOf<typeof double> = { type: 'failure', status: 400, data: { issues: [] } };
  // @ts-expect-error Not the type of the result
  const bad: ActionResultOf<typeof double> = { type: 'success', status: 200, data: { double: '1' } };
  void [result, data, issues, bad];
});

test('action: rerenders the current page with status 400 for invalid native form submissions', async ({ assert }) => {
  const res = await createRequestHandler(
    renderer,
    documentTemplate,
  )(request('/login?/check', { method: 'POST', body: new URLSearchParams({ count: 'x' }) }));
  assert.equal(res.status, 400);
  assert.equal((await res.text()).includes('"name":"check"'), true);
});

test('endpoint: validates and transforms input using a schema', async ({ assert }) => {
  const handler = createRequestHandler(renderer, documentTemplate);
  assert.deepEqual(await (await handler(request('/count?count=2'))).json(), { double: 4 });
  const invalid = await handler(request('/count?count=a'));
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), {
    status: 400,
    message: 'Invalid input',
    issues: [{ message: 'Invalid', path: ['count'] }],
  });
});

test('endpoint: honors status and headers from `json()` and rejects non-JSON bodies with 415', async ({ assert }) => {
  const handler = createRequestHandler(renderer, documentTemplate);
  const post = (body: string, type: string) =>
    handler(
      request('/count', { method: 'POST', body, headers: { 'content-type': type, 'sec-fetch-site': 'same-origin' } }),
    );
  const created = await post('{"count":3}', 'application/json');
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('x-count'), '3');
  assert.deepEqual(await created.json(), { double: 6 });
  // Form data will not be parsed. Instead, display the actual reason rather than schema errors.
  const form = await post('count=3', 'application/x-www-form-urlencoded');
  assert.equal(form.status, 415);
  assert.match((await form.json()).message, /expected `application\/json`, got `application\/x-www-form-urlencoded`/);
});

test('createRequestHandler: rejects cross-origin form submissions and server-only element requests', async ({
  assert,
}) => {
  const handler = createRequestHandler(renderer, documentTemplate);
  const submit = (headers: Record<string, string>) =>
    handler(request('/me?/login', { method: 'POST', body: new URLSearchParams({ token: 'x' }), headers }));
  assert.equal((await submit({ 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await submit({ 'sec-fetch-site': 'same-site' })).status, 403);
  assert.equal((await submit({ 'sec-fetch-site': 'same-origin' })).status, 303);
  // Browsers not supporting `Sec-Fetch-Site` and reverse proxies that allow protocol changes are also permitted.
  assert.equal((await submit({ origin: 'https://evil.com' })).status, 403);
  assert.equal((await submit({ origin: 'https://localhost' })).status, 303);
  const body = JSON.stringify({ url: '/', elements: [] });
  const res = await handler(
    request('/__gemkit_element', { method: 'POST', body, headers: { 'sec-fetch-site': 'cross-site' } }),
  );
  assert.equal(res.status, 403);
});

test('createRequestHandler: streams the page', async ({ assert }) => {
  const handler = createRequestHandler(renderer, documentTemplate);
  const res = await handler(request('/me', { headers: { cookie: 'token=t' } }));
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(res.headers.get('set-cookie'), 'seen=1; Path=/; HttpOnly; SameSite=Lax');
  assert.match(await res.text(), /token: .*t<\/p>.*<\/html>$/);
});

test('createRequestHandler: bypasses prerendered files for page and data requests with query parameters', async ({
  assert,
}) => {
  const webDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemkit-'));
  fs.mkdirSync(path.join(webDir, 'posts/1'), { recursive: true });
  fs.writeFileSync(path.join(webDir, 'posts/1/index.html'), 'prerendered');
  fs.writeFileSync(path.join(webDir, 'posts/1/__data.json'), '"prerendered"');
  const handler = createRequestHandler(renderer, documentTemplate, { webDir });
  assert.equal(await (await handler(request('/posts/1'))).text(), 'prerendered');
  assert.match(await (await handler(request('/posts/1?a=1'))).text(), /<title>Post 1 \| Site<\/title>/);
  assert.equal(await (await handler(request('/posts/1/__data.json'))).json(), 'prerendered');
  const { data } = await (await handler(request('/posts/1/__data.json?a=1'))).json();
  assert.equal(data['gemkit-page-post'].id, '1');
  // Invalid URL encoding
  assert.equal((await handler(request('/%E0%A4%A'))).status, 404);
  fs.rmSync(webDir, { recursive: true });
});

test('createRequestHandler: prevents shared caching when rendering reads the request', async ({ assert }) => {
  const handler = createRequestHandler(renderer, documentTemplate);
  const me = await handler(request('/me', { headers: { cookie: 'token=t' } }));
  assert.equal(me.headers.get('cache-control'), 'private, no-store');
  const data = await handler(request('/me/__data.json', { headers: { cookie: 'token=t' } }));
  assert.equal(data.headers.get('cache-control'), 'private, no-store');
  assert.equal((await handler(request('/posts/1'))).headers.get('cache-control'), null, 'Request was not read');
});

test('createRequestHandler: uses the configured origin', async ({ assert }) => {
  const handler = createRequestHandler(renderer, documentTemplate, { origin: 'https://example.com' });
  const submit = (headers: Record<string, string>) =>
    handler(request('/me?/login', { method: 'POST', body: new URLSearchParams({ token: 'x' }), headers }));
  // The reverse proxy receives requests using the `http:` protocol, yet the cookie still includes the `Secure` flag.
  const res = await submit({ origin: 'https://example.com' });
  assert.equal(res.status, 303);
  assert.match(res.headers.get('set-cookie')!, /; Secure/);
  assert.equal((await submit({ origin: 'http://localhost' })).status, 403, 'Compare with configured origin');
});

test('prerenderPage: skips pages that read the request', async ({ assert }) => {
  const prerender = async (path: string) => !!(await prerenderPage(renderer, documentTemplate, path));
  assert.equal(await prerender('/me'), false);
  assert.equal(await prerender('/zh/me'), false);
  assert.equal(await prerender('/posts/1'), true);
  // `handle` read the cookie
  assert.equal(await prerender('/admin'), false);
  assert.equal(await prerender('/zh/admin'), false);
});

test('getPaths: expands dynamic routes for each locale', async ({ assert }) => {
  const paths = ['/slow', '/posts/1', '/posts/2', '/tags/a', '/tags/b%20c', '/me', '/login', '/docs/a/b'];
  assert.deepEqual(await renderer.getPaths(), [...paths, '/', ...paths.map((path) => `/zh${path}`), '/zh']);
});

test('hasServerData: detects pages with server modules', ({ assert }) => {
  assert.equal(renderer.hasServerData('/posts/1'), true);
  assert.equal(renderer.hasServerData('/zh/posts/1'), true);
  assert.equal(renderer.hasServerData('/'), false);
});

const noteKey = getServerElementKey('app-server-note', { text: 'hi' }, {});

test('renderDocument: collects server-only elements during prerendering', async ({ assert }) => {
  const serverElements = new Map<string, string>();
  await (await renderer.renderDocument(documentTemplate, '/', { serverElements })).text();
  assert.deepEqual([...serverElements.keys()], [noteKey]);
});

test('renderElements: renders server-only elements on the page', async ({ assert }) => {
  const elements = [{ tag: 'app-server-note', attrs: { text: 'x' }, props: {} }];
  const response = await renderer.renderElements(
    request('/__gemkit_element', { method: 'POST', body: JSON.stringify({ url: '/zh', elements }) }),
  );
  assert.match((await response.json()).html[0], /note: .*x/);
});

test('renderDocument: skips pages with `prerender = false`', async ({ assert }) => {
  assert.equal(await renderer.prerenderDocument(documentTemplate, '/me'), undefined);
});

test('renderDocument: renders the 404 page with status 404 when `load` calls `notFound()`', async ({ assert }) => {
  const response = await renderer.renderDocument(documentTemplate, '/posts/missing');
  const result = await response.text();
  assert.equal(response.status, 404);
  assert.match(result, /<title>Not Found \| Site<\/title>/);
  assert.match(result, /<gemkit-page-error ssr-props=""[^>]*>.*>404<.*Not Found.*<\/gemkit-page-error>/s);
  // Render error page directly during hydration
  assert.match(result, /"error":\{"tag":"gemkit-page-post","status":404,"message":"Not Found"\}/);
});

test('loadData: identifies the failing route when `load` calls `notFound()`', async ({ assert }) => {
  assert.deepEqual(await loadData('/posts/missing/__data.json'), {
    status: 200,
    body: { data: {}, error: { tag: 'gemkit-page-post', status: 404, message: 'Not Found' } },
  });
});

test('handle: runs before each request and can redirect', async ({ assert }) => {
  const { status, headers } = await renderer.renderDocument(documentTemplate, request('/admin'));
  assert.equal(status, 302);
  assert.equal(headers.get('location'), '/login');
  assert.deepEqual(await (await renderer.loadData(request('/admin/__data.json'))).json(), { redirect: '/login' });
  const page = await renderer.renderDocument(documentTemplate, request('/admin', { headers: { cookie: 'user=a' } }));
  assert.equal(page.status, 404);
  // Read cookie
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  // The `path` and the redirect application path do not include the language prefix, redirecting to the current language.
  const zh = await renderer.renderDocument(documentTemplate, request('/zh/admin'));
  assert.equal(zh.headers.get('location'), '/zh/login');
  assert.deepEqual(await (await renderer.loadData(request('/zh/admin/__data.json'))).json(), { redirect: '/zh/login' });
});

test('redirect: prefixes application paths with the active locale and preserves absolute URLs', async ({ assert }) => {
  // Each request has its own history
  const location = (path: string) =>
    runInRequest(() => {
      history.basePath = '/zh';
      return localizeLocation(path);
    });
  assert.equal(location('/'), '/zh');
  assert.equal(location('/me?a=1'), '/zh/me?a=1');
  assert.equal(location('https://example.com/me'), 'https://example.com/me');
  assert.equal(location('//example.com/me'), '//example.com/me');
  // API routes have no language. Prefix with `$gemkit/api` on the client side.
  assert.equal((await renderer.runEndpoint(request('/old'))).headers.get('location'), '/new');
});

test('handle: populates locals before rendering server-only elements', async ({ assert }) => {
  const body = JSON.stringify({ url: '/admin', elements: [{ tag: 'app-server-user', attrs: {}, props: {} }] });
  const denied = await renderer.renderElements(request('/__gemkit_element', { method: 'POST', body }));
  assert.deepEqual(await denied.json(), { html: null });
  assert.equal(denied.headers.get(REDIRECT_HEADER), '/login');
  const response = await renderer.renderElements(
    request('/__gemkit_element', { method: 'POST', body, headers: { cookie: 'user=a' } }),
  );
  assert.match((await response.json()).html[0], /user: .*a/);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
});

test('getRequestEvent: requires an active server request', ({ assert }) => {
  assert.throws(() => getRequestEvent(), /`getRequestEvent` can only be called in a server request/);
});

test('endpoint: dispatches by HTTP method and serializes non-Response values as JSON', async ({ assert }) => {
  const handler = createRequestHandler(renderer, documentTemplate);
  assert.deepEqual(await (await handler(request('/api/likes/a'))).json(), { likes: 0 });
  const post = (slug: string, init: RequestInit = {}) =>
    handler(request(`/api/likes/${slug}`, { method: 'POST', body: JSON.stringify({ count: 2 }), ...init }));
  const res = await post('a');
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { likes: 2 });
  assert.equal(res.headers.get('set-cookie'), 'liked=a; Path=/; HttpOnly; SameSite=Lax');
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  // Trailing `/` and `HEAD` use `GET`
  assert.deepEqual(await (await handler(request('/api/likes/a/'))).json(), { likes: 2 });
  const head = await handler(request('/api/likes/a', { method: 'HEAD' }));
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  // No corresponding request method
  const del = await handler(request('/api/likes/a', { method: 'DELETE' }));
  assert.equal(del.status, 405);
  assert.equal(del.headers.get('allow'), 'GET, POST');
  // `error` returns a JSON error response
  const locked = await post('locked');
  assert.equal(locked.status, 403);
  assert.deepEqual(await locked.json(), { status: 403, message: 'Locked' });
  // Cross-origin form requests are rejected; JSON requests require preflight, limited by CORS.
  assert.equal(
    (await post('b', { headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'text/plain' } })).status,
    403,
  );
  assert.equal(
    (await post('b', { headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' } })).status,
    201,
  );
});

test('endpoint: reads `GET` inputs from the query string and other inputs from JSON bodies', async ({ assert }) => {
  const handler = createRequestHandler(renderer, documentTemplate);
  assert.deepEqual(await (await handler(request('/echo?a=1&b=2'))).json(), { a: '1', b: '2' });
  const put = (body: string, type: string) =>
    handler(request('/echo', { method: 'PUT', body, headers: { 'content-type': type } }));
  assert.deepEqual(await (await put('{"a":[1]}', 'application/json')).json(), { input: { a: [1] } });
  // When not JSON, `input` is absent and the handler reads `request` itself.
  assert.deepEqual(await (await put('a=1', 'application/x-www-form-urlencoded')).json(), {});
  const invalid = await put('{', 'application/json');
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { status: 400, message: 'Invalid JSON' });
});

test('endpoint: runs `handle` first and honors redirects', async ({ assert }) => {
  const denied = await renderer.runEndpoint(request('/admin/api'));
  assert.equal(denied.status, 302);
  assert.equal(denied.headers.get('location'), '/login');
  const res = await renderer.runEndpoint(request('/admin/api', { headers: { cookie: 'user=a' } }));
  assert.equal(await res.json(), 'a');
  const old = await renderer.runEndpoint(request('/old'));
  assert.equal(old.status, 301);
  assert.equal(old.headers.get('location'), '/new');
  // Mismatched paths are not API routes
  assert.equal(renderer.matchEndpoint('/api/likes'), undefined);
  assert.equal(createRequestHandler(renderer, documentTemplate).isEndpoint('/api/likes/a'), true);
});

test('getRevalidate: selects the shortest revalidation interval across the page and its layouts', async ({
  assert,
}) => {
  assert.equal(await renderer.getRevalidate('/tags/a'), 60);
  assert.equal(await renderer.getRevalidate('/zh/tags/a'), 60);
  assert.equal(await renderer.getRevalidate('/posts/1'), undefined);
});

test('createRequestHandler: caches ISR pages and refreshes stale entries in the background', async ({ assert }) => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemkit-'));
  const handler = createRequestHandler(renderer, documentTemplate, { isrStore: createFsStore(cacheDir) });
  const getVersion = async (url: string) =>
    (await (await handler(request(url))).json()).data['gemkit-page-tag'].version;
  const html = await (await handler(request('/tags/a'))).text();
  assert.match(html, /<gemkit-page-tag/);
  // Output pages, data, and element files just like prerendering.
  assert.deepEqual(fs.readdirSync(path.join(cacheDir, 'tags/a')).sort(), [
    '__data.json',
    '__elements.json',
    'index.html',
  ]);
  const version = await getVersion('/tags/a/__data.json');
  assert.equal(await (await handler(request('/tags/a'))).text(), html);
  // Requests with query parameters do not use caching
  assert.notEqual(await getVersion('/tags/a/__data.json?x=1'), version);
  // After expiration, return the old content first
  const old = new Date(Date.now() - 61_000);
  fs.utimesSync(path.join(cacheDir, 'tags/a/__data.json'), old, old);
  assert.equal(await getVersion('/tags/a/__data.json'), version);
  for (let i = 0; i < 500 && (await getVersion('/tags/a/__data.json')) === version; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const regenerated = await getVersion('/tags/a/__data.json');
  assert.notEqual(regenerated, version);
  // Clear cache and then re-render
  await revalidatePath('/tags/a');
  assert.equal(fs.existsSync(path.join(cacheDir, 'tags/a/index.html')), false);
  assert.notEqual(await getVersion('/tags/a/__data.json'), regenerated);
  // Pages without `revalidate` and those that can't be statically prerendered are not cached.
  await handler(request('/posts/1'));
  await handler(request('/me', { headers: { cookie: 'token=t' } }));
  assert.deepEqual(fs.readdirSync(cacheDir), ['tags']);
  fs.rmSync(cacheDir, { recursive: true });
});

test('createRequestHandler: excludes redirects and error pages from the ISR cache', async ({ assert }) => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemkit-'));
  const handler = createRequestHandler(renderer, documentTemplate, { isrStore: createFsStore(cacheDir) });
  // The trailing `/` and those without `/` refer to the same page.
  assert.equal((await handler(request('/tags/a/'))).status, 200);
  assert.equal(fs.existsSync(path.join(cacheDir, 'tags/a/index.html')), true);
  assert.equal((await handler(request('/tags/missing'))).status, 404);
  assert.equal(fs.existsSync(path.join(cacheDir, 'tags/missing')), false);
  fs.rmSync(cacheDir, { recursive: true });
});

test('createFetchHandler: caches ISR pages on the CDN and skips personalized pages', async ({ assert }) => {
  const handler = createFetchHandler(renderer, documentTemplate, {
    cdnCache: (revalidate) => ['cdn-cache-control', `s-maxage=${revalidate}`],
  });
  const getHeader = async (url: string, init?: RequestInit) =>
    (await handler(request(url, init))).headers.get('cdn-cache-control');
  assert.equal(await getHeader('/tags/a'), 's-maxage=60');
  assert.equal(await getHeader('/tags/a/__data.json'), 's-maxage=60');
  assert.equal(await getHeader('/posts/1'), null);
  assert.equal(await getHeader('/tags/missing'), null);
  assert.equal(await getHeader('/me', { headers: { cookie: 'token=t' } }), null);
});

test('createCloudflareHandler: stores ISR entries in KV and refreshes stale content in `waitUntil`', async ({
  assert,
}) => {
  const kv = new Map<string, { value: string; metadata: any }>();
  const env = {
    GEMKIT_CACHE: {
      getWithMetadata: async (key: string) => kv.get(key) || { value: null, metadata: null },
      put: async (key: string, value: string, { metadata }: { metadata?: unknown } = {}) => {
        kv.set(key, { value, metadata });
      },
      delete: async (key: string) => {
        kv.delete(key);
      },
    },
  };
  const tasks: Promise<unknown>[] = [];
  const ctx = { waitUntil: (promise: Promise<unknown>) => tasks.push(promise) };
  const { fetch } = createCloudflareHandler(renderer, documentTemplate);
  const getVersion = async (url: string) =>
    (await (await fetch(request(url), env, ctx)).json()).data['gemkit-page-tag'].version;
  const version = await getVersion('/tags/a/__data.json');
  assert.deepEqual([...kv.keys()].sort(), ['/tags/a/__data.json', '/tags/a/__elements.json', '/tags/a/index.html']);
  assert.equal(await getVersion('/tags/a/__data.json'), version);
  assert.equal(tasks.length, 0);
  kv.get('/tags/a/__data.json')!.metadata = { time: Date.now() - 61_000 };
  assert.equal(await getVersion('/tags/a/__data.json'), version, 'Return the old content first');
  assert.equal(tasks.length, 1);
  await Promise.all(tasks);
  assert.notEqual(await getVersion('/tags/a/__data.json'), version);
});
