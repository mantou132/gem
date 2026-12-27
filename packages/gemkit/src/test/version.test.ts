// Install the DOM shim before Gem initializes.
import '@mantou/gem-ssr';

import test from 'node:test';

import { customElement, GemElement, html, template } from '@mantou/gem';
import { server } from '@mantou/gem-ssr/decorators';

import { fetchData, isOutdated } from '../cache';
import { ELEMENT_PATH } from '../constants';
import { prerenderPage } from '../handler';
import { setOutlets } from '../outlet';
import { page } from '../page';
import { pageRoute } from '../route';
import { createRenderer } from '../server';
import type { ServerModule } from '../types';

@customElement('app-server-version')
@server()
class ServerVersionElement extends GemElement {
  @template()
  #content = () => html`server`;
}

@page('Home')
class HomePage extends GemElement {
  @template()
  #content = () => html`<app-server-version></app-server-version>`;
}

const home = { tag: 'gemkit-page-index', load: async () => ({ default: HomePage }), server: true };

const serverModules: Record<string, () => Promise<ServerModule>> = {
  [home.tag]: async () => ({ load: () => 'home' }),
};

setOutlets({ '': [pageRoute('/', home, () => html`<gemkit-page-index></gemkit-page-index>`)] });

const renderer = createRenderer({ app: html`<gemkit-outlet></gemkit-outlet>`, serverModules, version: 'v1' });

const documentTemplate = '<!doctype html><html><head><title></title></head><body><!--gemkit-body--></body></html>';

test('version: includes the client build version in data and server element responses', async ({ assert }) => {
  const data = await renderer.loadData(new Request('http://localhost/__data.json'));
  assert.deepEqual(await data.json(), { data: { [home.tag]: 'home' }, version: 'v1' });
  const body = JSON.stringify({ url: '/', elements: [{ tag: 'app-server-version', attrs: {}, props: {} }] });
  const elements = await renderer.renderElements(
    new Request(`http://localhost${ELEMENT_PATH}`, { method: 'POST', body }),
  );
  assert.equal((await elements.json()).version, 'v1');
  const { files } = (await prerenderPage(renderer, documentTemplate, '/'))!;
  assert.equal(JSON.parse(files.get('/__data.json')!).version, 'v1');
  assert.equal(JSON.parse(files.get('/__elements.json')!).version, 'v1');
});

test('version: detects stale client code when data comes from a different build', async ({ assert, mock }) => {
  const respond = (file: object) => mock.method(globalThis, 'fetch', async () => Response.json(file));
  // No versioning during development
  respond({ data: { a: 1 } });
  assert.deepEqual(await fetchData('/__data.json', '/'), { data: { a: 1 } });
  respond({ data: { a: 1 }, version: 'v2' });
  await assert.rejects(fetchData('/__data.json', '/'), isOutdated);
  // The redirect URL also belongs to the new version.
  respond({ redirect: '/a', version: 'v2' });
  await assert.rejects(fetchData('/__data.json', '/'), isOutdated);
});

test('isOutdated: detects chunk load failures after redeployment', ({ assert }) => {
  const chunkError = new Error('Loading chunk 1 failed.');
  chunkError.name = 'ChunkLoadError';
  assert.equal(isOutdated(chunkError), true);
  const cssError = new Error('Loading CSS chunk 1 failed.') as Error & { code?: string };
  cssError.code = 'CSS_CHUNK_LOAD_FAILED';
  assert.equal(isOutdated(cssError), true);
  assert.equal(isOutdated(new TypeError('x is undefined')), false, 'Error in module');
});
