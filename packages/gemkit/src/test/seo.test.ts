import '@mantou/gem-ssr';

import assert from 'node:assert/strict';
import test from 'node:test';

import { GemElement, html, template } from '@mantou/gem';

import { prerenderPage } from '../handler';
import { getSeoLinks } from '../meta';
import { setOutlets } from '../outlet';
import { layout, page } from '../page';
import { layoutRoute, pageRoute } from '../route';
import { createRenderer } from '../server';
import { formatSitemap, sitemap } from '../sitemap';
import { htmlTemplate } from '../template';

@layout()
class RootLayout extends GemElement {
  @template()
  #content = () => html`<main><gemkit-outlet></gemkit-outlet></main>`;
}

@page('Home')
class HomePage extends GemElement {
  @template()
  #content = () => html`<h1>Home</h1>`;
}

@page('Compare')
class ComparePage extends GemElement {
  @template()
  #content = () => html`<h1>Compare</h1>`;
}

const root = { tag: 'gemkit-layout-seo-root', load: async () => ({ default: RootLayout }) };
const home = { tag: 'gemkit-page-seo-index', load: async () => ({ default: HomePage }) };
const compare = { tag: 'gemkit-page-seo-compare', load: async () => ({ default: ComparePage }) };

setOutlets({
  '': [layoutRoute(root, () => html`<gemkit-layout-seo-root></gemkit-layout-seo-root>`)('*')],
  [root.tag]: [
    pageRoute('/compare', compare, () => html`<gemkit-page-seo-compare></gemkit-page-seo-compare>`),
    pageRoute('/', home, () => html`<gemkit-page-seo-index></gemkit-page-seo-index>`),
  ],
});

const TEMPLATE = '<!doctype html><html><head><title></title></head><body><!--gemkit-body--></body></html>';

test('formatSitemap / sitemap: 转义、去重并输出标准 XML 与响应头', async () => {
  const res = sitemap(
    [
      'https://example.com/',
      'https://example.com/',
      {
        url: 'https://example.com/a?x=1&y=2',
        lastmod: new Date('2026-12-24T00:00:00.000Z'),
        changefreq: 'daily',
        priority: 0.8,
      },
    ],
    { headers: { 'cache-control': 'public, max-age=3600' } },
  );
  assert.equal(res.headers.get('content-type'), 'application/xml; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=3600');
  const body = await res.text();
  assert.equal(
    body,
    formatSitemap([
      'https://example.com/',
      {
        url: 'https://example.com/a?x=1&y=2',
        lastmod: '2026-12-24T00:00:00.000Z',
        changefreq: 'daily',
        priority: 0.8,
      },
    ]),
  );
  assert.match(body, /<loc>https:\/\/example\.com\/<\/loc>/);
  assert.match(body, /<loc>https:\/\/example\.com\/a\?x=1&amp;y=2<\/loc>/);
  assert.match(body, /<lastmod>2026-12-24T00:00:00\.000Z<\/lastmod>/);
  assert.match(body, /<changefreq>daily<\/changefreq><priority>0\.8<\/priority>/);
});

test('server SEO: 配置 site 时在 200 页面输出 canonical 和多语言 hreflang，404 页面不输出', async () => {
  const renderer = createRenderer({
    app: html`<gemkit-outlet></gemkit-outlet>`,
    site: 'https://example.com',
    languages: ['en', 'zh'],
    defaultLanguage: 'en',
  });

  const enRes = await renderer.renderDocument(TEMPLATE, new Request('https://example.com/compare'));
  const enHtml = await enRes.text();
  assert.equal(enRes.status, 200);
  assert.match(enHtml, /<link rel="canonical" href="https:\/\/example\.com\/compare">/);
  assert.match(enHtml, /<link rel="alternate" hreflang="en" href="https:\/\/example\.com\/compare">/);
  assert.match(enHtml, /<link rel="alternate" hreflang="zh" href="https:\/\/example\.com\/zh\/compare">/);
  assert.match(enHtml, /<link rel="alternate" hreflang="x-default" href="https:\/\/example\.com\/compare">/);

  const zhRes = await renderer.renderDocument(TEMPLATE, new Request('https://example.com/zh/compare'));
  const zhHtml = await zhRes.text();
  assert.equal(zhRes.status, 200);
  assert.match(zhHtml, /<link rel="canonical" href="https:\/\/example\.com\/zh\/compare">/);

  const notFoundRes = await renderer.renderDocument(TEMPLATE, new Request('https://example.com/missing'));
  const notFoundHtml = await notFoundRes.text();
  assert.equal(notFoundRes.status, 404);
  assert.doesNotMatch(notFoundHtml, /rel="canonical"/);
});

test('server SEO: 未配置 site 时不输出 canonical；跳转页状态码不是 200', async () => {
  const renderer = createRenderer({
    app: html`<gemkit-outlet></gemkit-outlet>`,
    languages: ['en', 'zh'],
    defaultLanguage: 'en',
    prefixDefaultLanguage: true,
  });

  const res = await renderer.renderDocument(TEMPLATE, new Request('https://example.com/en/compare'));
  assert.doesNotMatch(await res.text(), /rel="canonical"/);

  const redirectResult = await prerenderPage(renderer, TEMPLATE, '/compare');
  assert.equal(redirectResult?.status, 302);

  const pageResult = await prerenderPage(renderer, TEMPLATE, '/en/compare');
  assert.equal(pageResult?.status, 200);
});

test('htmlTemplate: 将静态 HTML 字符串作为模版渲染，服务端不写入全局缓存', () => {
  const first = htmlTemplate('<p>hello</p>');
  const second = htmlTemplate('<p>hello</p>');
  assert.deepEqual(first.strings.raw, ['<p>hello</p>']);
  assert.notEqual(first.strings, second.strings);
});

test('SEO：官网、无前缀页面和仅部分语言可用的动态页面', () => {
  const links = (path: string, languages: string[]) =>
    getSeoLinks('https://example.com', path, languages, 'en', (lang) => `/${lang}/privacy`);
  assert.deepEqual(
    links('/ja/privacy', ['en', 'ja']).map(({ href }) => href),
    [
      'https://example.com/ja/privacy',
      'https://example.com/en/privacy',
      'https://example.com/ja/privacy',
      'https://example.com/en/privacy',
    ],
  );
  assert.deepEqual(links('/login', []), [{ rel: 'canonical', hreflang: '', href: 'https://example.com/login' }]);
  assert.equal(links('/ja/posts/1', ['ja']).length, 1);
  assert.deepEqual(
    links('/ja/privacy', ['zh', 'ja']).map(({ hreflang }) => hreflang),
    ['', 'zh', 'ja'],
  );
});
