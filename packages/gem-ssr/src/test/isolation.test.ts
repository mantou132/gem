import '../lib/shim';

import test from 'node:test';

import {
  connectStore,
  createState,
  createStore,
  customElement,
  GemElement,
  history,
  html,
  template,
} from '@mantou/gem';
import { I18n } from '@mantou/gem/helper/i18n';

import { renderToString, runInRequest } from '..';
import { server } from '../decorators';
import { theme, themed } from './fixtures/themes';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const userStore = createStore({ name: 'guest' });

@customElement('iso-user')
@connectStore(userStore)
export class IsoUserElement extends GemElement {
  #state = createState({ path: '' });

  @server()
  #load = async () => {
    await delay(Number(userStore.name.length) * 5);
    this.#state({ path: history.getParams().path });
  };

  @template()
  #render = () => html`${userStore.name}@${this.#state.path}`;
}

// Other requests modify the store during waiting period
@customElement('iso-writer')
export class IsoWriterElement extends GemElement {
  @server()
  #load = async () => {
    await delay(1);
    userStore({ name: 'writer' });
  };
}

const i18n = new I18n({
  fallbackLanguage: 'en',
  resources: { en: { hello: 'Hello' }, zh: { hello: '你好' } },
});

@customElement('iso-i18n')
export class IsoI18nElement extends GemElement {
  @server()
  #load = () => delay(i18n.currentLanguage === 'en' ? 10 : 1);

  @template()
  #render = () => html`${i18n.get('hello')}`;
}

const text = (result: string) => result.replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, '');

test('isolates stores, history, and location across concurrent requests', async ({ assert }) => {
  const names = ['alice', 'bob', 'carol-long-name', 'd'];
  const results = await Promise.all(
    names.map((name) =>
      runInRequest(() => {
        userStore({ name });
        return renderToString(html`<iso-user></iso-user>`, { url: `http://localhost/${name}` });
      }),
    ),
  );
  assert.deepEqual(
    results.map((r) => text(r).split('{')[0]),
    names.map((name) => `${name}@/${name}`),
  );
  assert.equal(userStore.name, 'guest', 'Do not modify global values');
});

test('isolates elements from store updates in other requests', async ({ assert }) => {
  const [a, b] = await Promise.all([
    runInRequest(() => {
      userStore({ name: 'alice' });
      return renderToString(html`<iso-user></iso-user>`);
    }),
    renderToString(html`<iso-writer></iso-writer><iso-user></iso-user>`),
  ]);
  assert.match(text(a), /^alice@\//);
  assert.match(text(b), /^writer@\//);
  assert.equal(userStore.name, 'guest');
});

test('runInRequest: renders with state set in the same request', async ({ assert }) => {
  const result = await runInRequest(async () => {
    userStore({ name: 'inner' });
    await delay(1);
    return renderToString(html`<iso-user></iso-user>`);
  });
  assert.match(text(result), /^inner@\//);
  assert.equal(userStore.name, 'guest');
});

test('runInRequest: scopes basePath changes to the current request', async ({ assert }) => {
  const result = await runInRequest(() => {
    history.basePath = '/zh';
    return renderToString(html`<iso-user></iso-user>`, { url: 'http://localhost/a' });
  });
  assert.match(text(result), /^guest@\/a/);
  assert.equal(history.basePath, '');
});

test('isolates the active language across concurrent requests', async ({ assert }) => {
  const results = await Promise.all(
    ['en', 'zh'].map((lang) =>
      runInRequest(async () => {
        await i18n.setLanguage(lang);
        return renderToString(html`<iso-i18n></iso-i18n>`);
      }),
    ),
  );
  assert.deepEqual(
    results.map((r) => text(r).split('{')[0]),
    ['Hello', '你好'],
  );
  assert.equal(i18n.currentLanguage, 'en', 'Do not modify the global language');
});

test('scopes theme styles to the current request', async ({ assert }) => {
  const colors = ['blue', 'green'];
  const results = await Promise.all(
    colors.map((textColor) =>
      runInRequest(async () => {
        theme({ textColor });
        await Promise.resolve();
        return renderToString(themed());
      }),
    ),
  );
  results.forEach((html, i) => assert.ok(html.includes(`--text-color-app-theme:${colors[i]};`)));
  assert.match(await renderToString(themed()), /--text-color-app-theme:red;/);
});

test('loads the correct language per request when concurrent requests first import the same submodule', async ({
  assert,
}) => {
  const app = new I18n({ fallbackLanguage: 'en', resources: { en: {}, ja: {} } });
  const createPage = () =>
    app.createSubModule('page', {
      en: async () => ({ default: { title: 'Home' } }),
      ja: async () => ({ default: { title: 'ホーム' } }),
    });
  let page: ReturnType<typeof createPage>;
  const render = (lang: string) =>
    runInRequest(async () => {
      await app.setLanguage(lang);
      page ||= createPage();
      await app.ready;
      return page.get('title');
    });
  assert.deepEqual(await Promise.all([render('en'), render('ja')]), ['Home', 'ホーム']);
});
