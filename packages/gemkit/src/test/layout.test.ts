// Install the DOM shim before Gem initializes.
import '@mantou/gem-ssr';

import test from 'node:test';

import { GemElement, html, template } from '@mantou/gem';

import { error, redirect } from '../error';
import { setOutlets } from '../outlet';
import { layout, page } from '../page';
import { layoutRoute, pageRoute } from '../route';
import { createRenderer } from '../server';
import type { ServerModule } from '../types';

@layout()
class RootLayout extends GemElement {
  @template()
  #content = () => html`<gemkit-outlet></gemkit-outlet>`;
}

@page('Editor')
class EditorPage extends GemElement {
  @template()
  #content = () => html`editor`;
}

@layout()
class DocsLayout extends GemElement {
  @template()
  #content = () => html`<gemkit-outlet></gemkit-outlet>`;
}

@page('Pair')
class PairPage extends GemElement {
  @template()
  #content = () => html`pair`;
}

const root = { tag: 'gemkit-layout-root', load: async () => ({ default: RootLayout }), server: true };
const editor = { tag: 'gemkit-page-editor', load: async () => ({ default: EditorPage }), server: true };
const docs = { tag: 'gemkit-layout-docs', load: async () => ({ default: DocsLayout }) };
const pair = { tag: 'gemkit-page-a-b', load: async () => ({ default: PairPage }), server: true };

const serverModules: Record<string, () => Promise<ServerModule>> = {
  [root.tag]: async () => ({
    prerender: false,
    load: ({ cookies }) => ({ user: cookies.get('user') ?? null }),
    // The layout's action applies to all pages within it.
    actions: {
      logout: ({ cookies, params }) => {
        cookies.delete('user');
        return { from: 'root', params };
      },
      rename: () => 'root',
      fail: () => error(403, 'Forbidden'),
    },
  }),
  // Started reading render results while waiting for data
  [editor.tag]: async () => ({
    load: async ({ cookies }) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return cookies.get('user') || redirect(302, '/login');
    },
  }),
  [pair.tag]: async () => ({
    prerender: false,
    load: () => 'pair data',
    // Override layout's corresponding action
    actions: { rename: ({ params }) => params },
  }),
};

// Just like the generated `routes.ts`
setOutlets({
  '': [
    layoutRoute(
      root,
      (props) => html`<gemkit-layout-root .params=${props.params} .data=${props.data}></gemkit-layout-root>`,
    )('*'),
  ],
  [root.tag]: [
    pageRoute(
      '/editor',
      editor,
      (params, data) => html`<gemkit-page-editor .params=${params} .data=${data}></gemkit-page-editor>`,
    ),
    // Static segments take precedence; `/docs/x` matches layout, not `/:a/:b`.
    layoutRoute(docs, (props) => html`<gemkit-layout-docs .params=${props.params}></gemkit-layout-docs>`)('/docs/*'),
    pageRoute('/:a/:b', pair, (_, data) => html`<gemkit-page-a-b .data=${data}></gemkit-page-a-b>`),
  ],
  [docs.tag]: [],
});

const renderer = createRenderer({
  app: html`<gemkit-outlet></gemkit-outlet>`,
  serverModules,
});

const documentTemplate = '<!doctype html><html><head><title></title></head><body><!--gemkit-body--></body></html>';

test('renderDocument: follows redirects from a nested page loader', async ({ assert }) => {
  const { status, headers } = await renderer.renderDocument(documentTemplate, new Request('http://localhost/editor'));
  assert.equal(status, 302);
  assert.equal(headers.get('location'), '/login');
});

test('renderDocument: renders pages inside layouts', async ({ assert }) => {
  const request = new Request('http://localhost/editor', { headers: { cookie: 'user=a' } });
  const response = await renderer.renderDocument(documentTemplate, request);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /editor/);
});

test('matches nested routes one level at a time on both the server and client', async ({ assert }) => {
  const request = new Request('http://localhost/docs/x', { headers: { cookie: 'user=a' } });
  const { status } = await renderer.renderDocument(documentTemplate, request);
  assert.equal(status, 404, 'The layout matches /docs/x but has no matching child page');
  const getData = async (url: string) =>
    ((await (await renderer.loadData(new Request(url))).json()) as { data: Record<string, unknown> }).data;
  assert.equal(
    (await getData('http://localhost/docs/x/__data.json'))[pair.tag],
    undefined,
    'Skip the data loader for `/:a/:b`',
  );
  assert.equal((await getData('http://localhost/other/x/__data.json'))[pair.tag], 'pair data');
});

test('runAction: resolves page and layout actions from the innermost scope first', async ({ assert }) => {
  const post = (url: string) =>
    renderer.runAction(
      documentTemplate,
      new Request(url, { method: 'POST', body: new FormData(), headers: { accept: 'application/json' } }),
    );
  const result = async (url: string) => (await post(url)).json();
  // The layout parameter does not include the sub-route portion.
  const logout = await post('http://localhost/a/b?/logout');
  assert.deepEqual(await logout.json(), { type: 'success', status: 200, data: { from: 'root', params: {} } });
  assert.match(logout.headers.get('set-cookie')!, /^user=;/);
  assert.deepEqual((await result('http://localhost/editor?/logout')).type, 'success');
  // Page overrides layout's corresponding action
  assert.deepEqual(await result('http://localhost/a/b?/rename'), {
    type: 'success',
    status: 200,
    data: { a: 'a', b: 'b' },
  });
  assert.deepEqual(await result('http://localhost/editor?/rename'), { type: 'success', status: 200, data: 'root' });
  // Error page rendering at the layout location
  assert.deepEqual(await result('http://localhost/a/b?/fail'), {
    type: 'error',
    error: { tag: root.tag, status: 403, message: 'Forbidden' },
  });
  // The layout's action is also not processed when no matching page is found.
  assert.equal((await post('http://localhost/docs/x?/logout')).status, 404);
  assert.equal((await post('http://localhost/a/b?/missing')).status, 404);
});
