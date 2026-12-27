import '@mantou/gem-ssr';

import assert from 'node:assert/strict';
import test from 'node:test';

import { GemElement, html, template } from '@mantou/gem';

import { prerenderPage } from '../handler';
import { getSeoLinks } from '../head';
import { setOutlets } from '../outlet';
import { layout, page } from '../page';
import { layoutRoute, pageRoute } from '../route';
import { createRenderer } from '../server';
import { formatSitemap, sitemap } from '../sitemap';
import { htmlTemplate } from '../template';

@layout({ jsonLd: { '@type': 'Organization', name: 'Gem' } })
class RootLayout extends GemElement {
  @template()
  #content = () => html`<main><gemkit-outlet></gemkit-outlet></main>`;
}

@page('Home')
class HomePage extends GemElement {
  @template()
  #content = () => html`<h1>Home</h1>`;
}

@page({
  title: 'Compare',
  load: () => ({ title: 'Compare </script><script>alert(1)</script>' }),
  jsonLd: async ({ data }) => [{ '@type': 'Article', headline: data.title }],
})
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

test('sitemap: escapes and deduplicates URLs and returns XML with the correct headers', async () => {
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

test('server SEO: keeps layout and page JSON-LD separate and escapes closing script tags', async () => {
  const renderer = createRenderer({ app: html`<gemkit-outlet></gemkit-outlet>` });
  const scripts = async (path: string) => {
    const response = await renderer.renderDocument(TEMPLATE, path);
    const [head] = (await response.text()).split('</head>');
    return Array.from(head.matchAll(/<script type="application\/ld\+json" data-gemkit>(.*?)<\/script>/g), (match) =>
      JSON.parse(match[1]),
    );
  };
  const organization = { '@type': 'Organization', name: 'Gem' };
  assert.deepEqual(await scripts('/compare'), [
    organization,
    [{ '@type': 'Article', headline: 'Compare </script><script>alert(1)</script>' }],
  ]);
  assert.deepEqual(await scripts('/'), [organization]);
});

test('server SEO: emits canonical and alternate links for successful pages and omits them on 404 pages', async () => {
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

test('server SEO: omits canonical links without a site URL and preserves redirect status codes', async () => {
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

test('htmlTemplate: renders static HTML without populating the global server cache', () => {
  const first = htmlTemplate('<p>hello</p>');
  const second = htmlTemplate('<p>hello</p>');
  assert.deepEqual(first.strings.raw, ['<p>hello</p>']);
  assert.notEqual(first.strings, second.strings);
});

test('SEO: limits alternate links to available locales and emits only a canonical link for unprefixed pages', () => {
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
