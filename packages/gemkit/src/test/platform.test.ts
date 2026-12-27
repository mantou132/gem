// Install the DOM shim before Gem initializes.
import '@mantou/gem-ssr';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { customElement, GemElement, html, template } from '@mantou/gem';
import { server } from '@mantou/gem-ssr/decorators';

import { cloudflare } from '../adapters/cloudflare';
import { createHandler as createCloudflareHandler } from '../adapters/cloudflare/runtime';
import { ELEMENT_PATH } from '../constants';
import { prerenderPage } from '../handler';
import { setOutlets } from '../outlet';
import { page } from '../page';
import { getRequestEvent } from '../request';
import { pageRoute } from '../route';
import { createRenderer } from '../server';
import type { ServerModule } from '../types';

declare module '../types' {
  interface PlatformEnv {
    GREETING?: string;
  }
}

@customElement('app-server-greeting')
@server()
class ServerGreetingElement extends GemElement {
  @template()
  #content = () => html`${getRequestEvent().platform?.env.GREETING}`;
}

@page('Home')
class HomePage extends GemElement {
  data: string;

  @template()
  #content = () => html`<p>${this.data}</p>`;
}

const home = { tag: 'gemkit-page-index', load: async () => ({ default: HomePage }), server: true };

const serverModules: Record<string, () => Promise<ServerModule>> = {
  [home.tag]: async () => ({
    revalidate: 60,
    load: ({ platform }) => platform?.env.GREETING ?? 'prerendered',
    actions: { greet: ({ platform }) => platform!.env.GREETING },
  }),
};

setOutlets({ '': [pageRoute('/', home, (_, data) => html`<gemkit-page-index .data=${data}></gemkit-page-index>`)] });

// Log entries for `handle` in background tasks
const logs: string[] = [];

const renderer = createRenderer({
  app: html`<gemkit-outlet></gemkit-outlet>`,
  serverModules,
  endpoints: [{ pattern: '/api/greeting', load: async () => ({ GET: ({ platform }) => platform!.env.GREETING }) }],
  appServerModule: {
    handle: ({ path, platform }, resolve) => {
      platform?.ctx.waitUntil(Promise.resolve().then(() => logs.push(path)));
      return resolve();
    },
  },
});

const documentTemplate = '<!doctype html><html><head><title></title></head><body><!--gemkit-body--></body></html>';

test('platform: passes Cloudflare bindings and context to hooks, loaders, actions, API routes, and server-only elements', async ({
  assert,
}) => {
  const tasks: Promise<unknown>[] = [];
  const env = { GREETING: 'hi' };
  const ctx = { waitUntil: (promise: Promise<unknown>) => tasks.push(promise) };
  const { fetch } = createCloudflareHandler(renderer, documentTemplate);
  const send = (url: string, init?: RequestInit) => fetch(new Request(`http://localhost${url}`, init), env, ctx);

  assert.match(await (await send('/')).text(), /-->hi<\/p>/);
  assert.deepEqual(await (await send('/__data.json')).json(), { data: { [home.tag]: 'hi' } });
  const action = await send('/?/greet', { method: 'POST', headers: { accept: 'application/json' } });
  assert.deepEqual(await action.json(), { type: 'success', status: 200, data: 'hi' });
  assert.equal(await (await send('/api/greeting')).json(), 'hi');
  const elements = await send(ELEMENT_PATH, {
    method: 'POST',
    body: JSON.stringify({ url: '/', elements: [{ tag: 'app-server-greeting', attrs: {}, props: {} }] }),
  });
  assert.match((await elements.json()).html[0], /hi/);
  await Promise.all(tasks);
  assert.deepEqual(logs, ['/', '/', '/', '/api/greeting', '/']);
});

test('platform: exposes platform context during ISR but omits it at build time', async ({ assert }) => {
  const prerendered = (await prerenderPage(renderer, documentTemplate, '/'))!;
  assert.match(prerendered.files.get('/index.html')!, /-->prerendered<\/p>/);
  const env = { GREETING: 'isr' };
  const ctx = { waitUntil: () => {} };
  const isr = (await prerenderPage(renderer, documentTemplate, '/', { env, ctx }))!;
  assert.match(isr.files.get('/index.html')!, /-->isr<\/p>/);
  assert.equal(isr.files.get('/__data.json'), JSON.stringify({ data: { [home.tag]: 'isr' } }));
});

test('Cloudflare: merges exports from `src/worker.ts`', async ({ assert }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gemkit-cloudflare-'));
  const srcDir = path.join(root, 'src');
  const distDir = path.join(root, 'dist');
  const write = (dir: string) =>
    cloudflare().write({
      rootPath: root,
      srcDir: dir,
      distDir,
      webDir: path.join(distDir, 'web'),
      serverDir: path.join(distDir, 'server'),
      cacheDir: path.join(distDir, 'cache'),
      handlerFile: path.join(distDir, 'server/handler.js'),
      template: '<html></html>',
    });
  const read = () => fs.readFileSync(path.join(distDir, 'cloudflare/index.js'), 'utf8');
  try {
    fs.mkdirSync(srcDir);
    await write(srcDir);
    assert.equal(
      read(),
      'import { createHandler } from "../server/handler.js";\n\nexport default createHandler("<html></html>");\n',
    );
    fs.writeFileSync(path.join(srcDir, 'worker.ts'), '');
    await write(srcDir);
    assert.equal(
      read(),
      [
        'import { createHandler } from "../server/handler.js";',
        'import * as worker from "../../src/worker.ts";',
        '',
        'export * from "../../src/worker.ts";',
        '',
        'export default { ...worker.default, fetch: createHandler("<html></html>").fetch };',
        '',
      ].join('\n'),
    );
  } finally {
    fs.rmSync(root, { recursive: true });
  }
});
