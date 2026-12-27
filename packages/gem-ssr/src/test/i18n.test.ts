import './dom';

import test from 'node:test';

import { STORES_SCRIPT_ID } from '../constants';
import { ssr } from './ssr';

import '../client';

const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '');

const getStores = (html: string) => {
  const json = new RegExp(`<script type="application/json" id="${STORES_SCRIPT_ID}">(.*?)</script>`).exec(html)?.[1];
  return (json ? JSON.parse(json) : {}) as Record<string, { currentLanguage: string; currentLanguagePack: object }>;
};

const tick = () => new Promise((resolve) => setTimeout(resolve));

/** Node's `localStorage` is unavailable. Simulating it with a Map; `Object.keys` returns the stored keys. */
const mockStorage = () => {
  const storage = new Map<string, string>();
  const value = new Proxy(
    {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    { ownKeys: () => [...storage.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) },
  );
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value });
  return storage;
};

test('i18n SSR: serializes active language packs with fallback messages', async ({ assert }) => {
  const html = await ssr('i18n.ts', 'page', 'zh', true);
  assert.equal(text(html), '你好 Only en子模块');
  const stores = getStores(html);
  assert.deepEqual(stores['i18n:gem-i18n'], {
    currentLanguage: 'zh',
    currentLanguagePack: { hello: '你好', onlyEn: 'Only en' },
  });
  assert.deepEqual(stores['i18n:gem-i18n-sub'], {
    currentLanguage: 'zh',
    currentLanguagePack: { title: '子模块', onlyEn: 'Only en' },
  });
  assert.equal('i18n:gem-i18n-unused' in stores, false, 'Unused submodules do not output');
});

test('i18n SSR: includes only modules used by the current request', async ({ assert }) => {
  const stores = getStores(await ssr('i18n.ts', 'page', 'en', false));
  assert.equal(stores['i18n:gem-i18n'].currentLanguage, 'en');
  assert.equal('i18n:gem-i18n-sub' in stores, false);
});

test('i18n SSR: `ready` waits for language packs from submodules created during rendering', async ({ assert }) => {
  const html = await ssr('i18n.ts', 'lateSubModule', 'zh');
  assert.equal(text(html), '后创建');
});

// The following is executed on the client side, using the output from the first test on the server side.
test('i18n client: reuses server-provided language packs without fetching them again', async ({ assert }) => {
  const storage = mockStorage();
  storage.set('gem-i18n:current', 'en');
  const container = document.createElement('div');
  container.innerHTML = await ssr('i18n.ts', 'page', 'zh', true);
  document.body.append(container);
  const { i18n, sub, loads } = await import('./fixtures/i18n');
  assert.equal(i18n.currentLanguage, 'zh');
  assert.equal(i18n.get('hello'), '你好');
  assert.equal(i18n.get('onlyEn'), 'Only en', 'Messages including fallback languages');
  assert.equal(sub.get('title'), '子模块');
  await i18n.ready;
  assert.deepEqual(loads, []);
  assert.equal(storage.get('gem-i18n:current'), 'en', 'Hydration must preserve the stored language preference');
});

test('i18n client: loads only the active language for submodules missing from the server response', async ({
  assert,
}) => {
  const { i18n, loads, loader } = await import('./fixtures/i18n');
  const lazy = i18n.createSubModule<{ title: string; onlyEn: string }>('lazy', {
    en: loader('lazy', 'en', { title: 'Lazy', onlyEn: 'Only en' }),
    zh: loader('lazy', 'zh', { title: '懒加载' }),
  });
  assert.equal(lazy.get('title'), '[title]', 'Before loading is complete');
  await i18n.ready;
  assert.equal(lazy.get('title'), '懒加载');
  assert.deepEqual(loads, ['lazy:zh']);

  // Load fallback language only when message is missing
  assert.equal(lazy.get('onlyEn'), '[onlyEn]');
  await tick();
  assert.equal(lazy.get('onlyEn'), 'Only en');
  assert.deepEqual(loads, ['lazy:zh', 'lazy:en']);
});

test('i18n client: waits for submodules before switching languages', async ({ assert }) => {
  const { i18n, sub } = await import('./fixtures/i18n');
  await i18n.setLanguage('en');
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(sub.currentLanguage, 'en');
  assert.equal(sub.get('title'), 'Sub');
});

test('i18n client: follows only the parent module and skips language caching for submodules', async ({ assert }) => {
  const { I18n } = await import('@mantou/gem/helper/i18n');
  const storage = mockStorage();
  const resources = { en: { text: 'en' }, zh: { text: 'zh' } };
  const app = new I18n({ cachePrefix: 'app', cache: true, fallbackLanguage: 'en', currentLanguage: 'en', resources });
  const lib = new I18n({ cachePrefix: 'lib', fallbackLanguage: 'en', currentLanguage: 'en', resources });
  const appSub = app.createSubModule('sub', resources);
  const libSub = lib.createSubModule('sub', resources);
  storage.clear();

  await app.setLanguage('zh');
  assert.equal(appSub.get('text'), 'zh');
  assert.equal(libSub.currentLanguage, 'en', 'Submodules of other main modules are unaffected');
  assert.deepEqual([...storage], [['app:current', 'zh']], 'Submodules not cached');
});

test('i18n client: uses cached translations until fresh translations arrive', async ({ assert }) => {
  const { I18n } = await import('@mantou/gem/helper/i18n');
  const storage = mockStorage();
  let version = 1;
  const create = () =>
    new I18n({
      cachePrefix: 'packs',
      cache: true,
      fallbackLanguage: 'en',
      currentLanguage: 'zh',
      resources: { en: { text: 'Hello' }, zh: async () => ({ default: { text: `你好 ${version}` } }) },
    });

  const first = create();
  assert.equal(first.get('text'), 'Hello', 'Uses fallback language before loading completes when uncached');
  await first.ready;
  assert.equal(first.get('text'), '你好 1');
  assert.equal(storage.get('packs:pack:zh'), JSON.stringify({ text: '你好 1' }));

  // Simulate page refresh
  version = 2;
  const { connect } = await import('@mantou/gem');
  const second = create();
  let translation = '';
  const disconnect = connect(second.store, () => {
    translation = second.get('text');
  });
  assert.equal(second.get('text'), '你好 1', 'Uses cache synchronously after construction');
  await second.ready;
  await tick();
  disconnect();
  assert.equal(translation, '你好 2');
  assert.equal(second.get('text'), '你好 2', 'Update after loading is complete');
  assert.equal(storage.get('packs:pack:zh'), JSON.stringify({ text: '你好 2' }));

  // Cache submodule language packs without storing a separate language preference.
  const sub = second.createSubModule('sub', { en: { title: 'Sub' }, zh: async () => ({ title: '子模块' }) });
  await second.ready;
  assert.equal(sub.get('title'), '子模块');
  assert.equal(storage.has('packs-sub:pack:zh'), true);
  assert.equal(storage.has('packs-sub:current'), false);
});

test('i18n client: skips language pack storage when caching is disabled', async ({ assert }) => {
  const { I18n } = await import('@mantou/gem/helper/i18n');
  const storage = mockStorage();
  const i18n = new I18n({
    cachePrefix: 'nocache',
    fallbackLanguage: 'en',
    currentLanguage: 'zh',
    resources: { en: { text: 'Hello' }, zh: async () => ({ text: '你好' }) },
  });
  await i18n.ready;
  assert.equal(i18n.get('text'), '你好');
  assert.equal(storage.size, 0);
});

test('i18n client: switches all modules together once their language packs are ready', async ({ assert }) => {
  const { I18n } = await import('@mantou/gem/helper/i18n');
  mockStorage();
  let resolve!: () => void;
  const zhPack = new Promise<{ title: string }>((r) => (resolve = () => r({ title: '子模块' })));
  const main = new I18n({
    cachePrefix: 'atomic',
    fallbackLanguage: 'en',
    currentLanguage: 'en',
    resources: { en: { text: 'Hello' }, zh: { text: '你好' } },
  });
  const sub = main.createSubModule('sub', { en: { title: 'Sub' }, zh: () => zhPack });

  const switching = main.setLanguage('zh');
  await tick();
  assert.equal(main.get('text'), 'Hello', 'Main module does not switch before child module is loaded');
  assert.equal(sub.currentLanguage, 'en');

  resolve();
  await switching;
  assert.equal(main.get('text'), '你好');
  assert.equal(sub.get('title'), '子模块');
});

test('i18n client: batches element updates across modules', async ({ assert }) => {
  const { I18n } = await import('@mantou/gem/helper/i18n');
  mockStorage();
  const resources = { en: async () => ({ text: 'en' }), zh: async () => ({ text: 'zh' }) };
  const main = new I18n({ cachePrefix: 'batch', fallbackLanguage: 'en', currentLanguage: 'en', resources });
  main.createSubModule('a', resources);
  main.createSubModule('b', resources);
  await main.ready;

  let updates = 0;
  const element = document.createElement('div');
  (element as any)[Symbol.for('gem@update')] = () => updates++;
  document.body.append(element);
  await main.setLanguage('zh');
  await tick();
  element.remove();
  assert.equal(updates, 1);
});

test('i18n client: ignores stale language packs after rapid language changes', async ({ assert }) => {
  const { I18n } = await import('@mantou/gem/helper/i18n');
  mockStorage();
  let resolve!: () => void;
  const zhPack = new Promise<{ text: string }>((r) => (resolve = () => r({ text: '你好' })));
  const main = new I18n({
    cachePrefix: 'race',
    fallbackLanguage: 'en',
    currentLanguage: 'en',
    resources: { en: { text: 'Hello' }, zh: () => zhPack, ja: async () => ({ text: 'こんにちは' }) },
  });
  const sub = main.createSubModule('sub', { en: { title: 'Sub' }, zh: { title: '子模块' }, ja: { title: 'サブ' } });

  const slow = main.setLanguage('zh');
  await main.setLanguage('ja');
  resolve();
  await slow;
  assert.equal(main.currentLanguage, 'ja');
  assert.equal(sub.get('title'), 'サブ');
  await main.ready;
  assert.equal(main.get('text'), 'こんにちは');
});

test('i18n client: forwards submodule fallbacks and language changes to parent subscribers until unsubscribe', async ({
  assert,
}) => {
  const { connect } = await import('@mantou/gem');
  const { I18n } = await import('@mantou/gem/helper/i18n');
  const main = new I18n({
    currentLanguage: 'ja',
    fallbackLanguage: 'en',
    cachePrefix: 'head',
    resources: { en: {}, ja: {}, zh: {} },
  });
  const sub = main.createSubModule<{ description: string }>('meta', {
    en: async () => ({ description: 'Description' }),
    ja: {},
    zh: { description: '描述' },
  });
  const updates: string[] = [];
  const disconnect = connect(main.store, () => updates.push(sub.get('description')));
  await main.ready;
  assert.deepEqual(updates, []);
  assert.equal(sub.get('description'), '[description]');
  await main.ready;
  assert.deepEqual(updates, ['Description']);
  await main.setLanguage('zh');
  await tick();
  assert.deepEqual(updates, ['Description', '描述']);
  disconnect();
  await main.setLanguage('en');
  await tick();
  assert.equal(updates.length, 2);
});
