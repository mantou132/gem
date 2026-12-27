// Install the DOM shim before Gem initializes.
import '@mantou/gem-ssr';

import test from 'node:test';

import { GemElement, html, template } from '@mantou/gem';

import { DATA_SCRIPT_ID } from '../constants';
import { notFound } from '../error';
import { setOutlets } from '../outlet';
import { layout, page } from '../page';
import { layoutRoute, pageRoute } from '../route';
import { createRenderer } from '../server';
import type { ServerModule } from '../types';

@layout()
class RootLayout extends GemElement {
  @template()
  #content = () => html`<nav>root</nav><gemkit-outlet></gemkit-outlet>`;
}

@page('Home')
class HomePage extends GemElement {
  @template()
  #content = () => html`home`;
}

// The module with `ssr = false` is replaced with an empty module during server-side build and will not be loaded.
const clientOnly = async (): Promise<never> => {
  throw new Error('client only');
};

const root = { tag: 'gemkit-layout-root', load: async () => ({ default: RootLayout }) };
const home = { tag: 'gemkit-page-index', load: async () => ({ default: HomePage }), server: true, noLoad: true };
const play = { tag: 'gemkit-page-play', load: clientOnly, server: true, ssr: false } as const;
const app = { tag: 'gemkit-layout-app', load: clientOnly, server: true, noLoad: true, ssr: false } as const;
const settings = { tag: 'gemkit-page-app-settings', load: clientOnly, server: true, ssr: false } as const;
const missing = { tag: 'gemkit-page-app-missing', load: clientOnly, server: true, ssr: false } as const;

const serverModules: Record<string, () => Promise<ServerModule>> = {
  // Only `actions`, no server-side data
  [home.tag]: async () => ({ actions: { like: () => null } }),
  [play.tag]: async () => ({ ssr: false, load: () => ({ rom: 'mario' }) }),
  [app.tag]: async () => ({ ssr: false }),
  [settings.tag]: async () => ({ load: ({ params }) => ({ params }) }),
  [missing.tag]: async () => ({ load: () => notFound() }),
};

setOutlets({
  '': [layoutRoute(root, () => html`<gemkit-layout-root></gemkit-layout-root>`)('*')],
  [root.tag]: [
    pageRoute('/play', play, () => html`<gemkit-page-play></gemkit-page-play>`),
    layoutRoute(app, () => html`<gemkit-layout-app></gemkit-layout-app>`)('/app/*'),
    pageRoute('/', home, () => html`<gemkit-page-index></gemkit-page-index>`),
  ],
  [app.tag]: [
    pageRoute('/app/settings', settings, () => html`<gemkit-page-app-settings></gemkit-page-app-settings>`),
    pageRoute('/app/missing', missing, () => html`<gemkit-page-app-missing></gemkit-page-app-missing>`),
  ],
});

const renderer = createRenderer({ app: html`<gemkit-outlet></gemkit-outlet>`, serverModules });

const documentTemplate = '<!doctype html><html><head><title></title></head><body><!--gemkit-body--></body></html>';

const render = async (path: string) => {
  const response = await renderer.renderDocument(documentTemplate, new Request(`http://localhost${path}`));
  return { status: response.status, html: await response.text() };
};

const getData = (html: string) =>
  JSON.parse(html.match(new RegExp(`<script type="application/json" id="${DATA_SCRIPT_ID}">(.*?)</script>`))![1]);

test('ssr = false: emits an empty outlet and embeds loader data in the document', async ({ assert }) => {
  const { status, html } = await render('/play');
  assert.equal(status, 200);
  assert.match(html, /<nav>root<\/nav>/);
  assert.doesNotMatch(html, /<gemkit-page-play/);
  assert.deepEqual(getData(html), { path: '/play', data: { [play.tag]: { rom: 'mario' } } });
  // Request data when client navigates
  const data = await renderer.loadData(new Request('http://localhost/play/__data.json'));
  assert.deepEqual(await data.json(), { data: { [play.tag]: { rom: 'mario' } } });
});

test('ssr = false: applies the layout setting to all nested pages', async ({ assert }) => {
  const { status, html } = await render('/app/settings');
  assert.equal(status, 200);
  assert.doesNotMatch(html, /<gemkit-layout-app|<gemkit-page-app-settings/);
  // Child routes are also not rendered on the server. Data is output together.
  assert.deepEqual(getData(html), { path: '/app/settings', data: { [settings.tag]: { params: {} } } });
  // Can prerender empty pages
  assert.deepEqual(await renderer.getPaths(), ['/play', '/', '/app/settings', '/app/missing']);
});

test('ssr = false: returns the loader error status and renders the error page on the client', async ({ assert }) => {
  const { status, html } = await render('/app/missing');
  assert.equal(status, 404);
  assert.deepEqual(getData(html), {
    path: '/app/missing',
    data: {},
    error: { tag: missing.tag, status: 404, message: 'Not Found' },
  });
});

test('omits data for routes without a server loader', async ({ assert }) => {
  const { html } = await render('/');
  assert.match(html, /home/);
  assert.doesNotMatch(html, new RegExp(DATA_SCRIPT_ID));
  const action = new Request('http://localhost/?/like', { method: 'POST', headers: { accept: 'application/json' } });
  assert.deepEqual(await (await renderer.runAction(documentTemplate, action)).json(), {
    type: 'success',
    status: 200,
    data: null,
  });
});

test('serves a client-rendered shell without running route loaders', async ({ assert }) => {
  const response = await renderer.prerenderDocument(documentTemplate, '/app/settings', { shell: true });
  const html = await response!.text();
  assert.match(html, /<gemkit-outlet/);
  assert.doesNotMatch(html, /<gemkit-layout-root|<nav>/);
  assert.doesNotMatch(html, new RegExp(DATA_SCRIPT_ID));
});
