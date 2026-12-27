import { escapeHtml } from './constants';
import type { Serializable } from './types';

export interface TitleOptions {
  /** Website title. Use this when the page has no title */
  title?: string;
  /** Page title template, `%s` will be replaced with the page title */
  titleTemplate?: string;
}

export function formatTitle(title: string | undefined, { title: siteTitle = '', titleTemplate = '%s' }: TitleOptions) {
  return title ? titleTemplate.replace('%s', title) : siteTitle;
}

type JsonLdObject = Record<string, Serializable>;
export type JsonLd = JsonLdObject | readonly JsonLdObject[];

interface Head {
  meta: Meta;
  jsonLd: string[];
}

/** The page's `<meta>` tag outputs `property` when the key contains a colon (e.g., `og:image`), otherwise it outputs `name`. Entries with a value of `undefined` are omitted. */
export type Meta = Record<string, string | undefined>;

const getAttrName = (key: string) => (key.includes(':') ? 'property' : 'name');

const entries = (meta: Meta) =>
  Object.entries(meta).filter((entry): entry is [string, string] => entry[1] !== undefined);

/** Server outputs to `<head>` */
export const formatHead = ({ meta, jsonLd }: Head) =>
  entries(meta)
    .map(([key, value]) => `<meta ${getAttrName(key)}="${escapeHtml(key)}" content="${escapeHtml(value)}">`)
    .join('') + jsonLd.map((json) => `<script type="application/ld+json" data-gemkit>${json}</script>`).join('');

let currentMeta: Meta = {};
// On hydration, even an empty list may need to clear server-rendered scripts.
let currentJsonLd: string[] | undefined;

/** First capture the server-side output markup, then update only the changed content items. */
export function updateHead({ meta, jsonLd }: Head) {
  for (const key of Object.keys({ ...currentMeta, ...meta })) {
    const value = meta[key];
    if (value === currentMeta[key]) continue;
    const attr = getAttrName(key);
    document.head.querySelectorAll(`meta[${attr}="${CSS.escape(key)}"]`).forEach((e) => e.remove());
    if (value === undefined) continue;
    const element = document.createElement('meta');
    element.setAttribute(attr, key);
    element.content = value;
    document.head.append(element);
  }
  currentMeta = meta;

  const previous = currentJsonLd;
  if (previous?.length === jsonLd.length && jsonLd.every((json, i) => json === previous[i])) return;

  const scripts = document.head.querySelectorAll<HTMLScriptElement>('script[type="application/ld+json"][data-gemkit]');
  jsonLd.forEach((json, index) => {
    const script = scripts[index] || document.createElement('script');
    if (script.textContent !== json) script.textContent = json;
    if (!scripts[index]) {
      script.type = 'application/ld+json';
      script.dataset.gemkit = '';
      document.head.append(script);
    }
  });
  for (let i = jsonLd.length; i < scripts.length; i++) scripts[i].remove();
  currentJsonLd = jsonLd;
}

/** Shared server and client canonical URLs and language alternates. Links are generated only for languages available in the current path. */
export function getSeoLinks(
  site: string,
  path: string,
  languages: string[],
  fallback: string,
  pathFor: (lang: string) => string,
) {
  const links = [{ rel: 'canonical', href: new URL(path, site).href, hreflang: '' }];
  if (languages.length > 1) {
    for (const lang of languages) {
      links.push({ rel: 'alternate', hreflang: lang, href: new URL(pathFor(lang), site).href });
    }
    if (languages.includes(fallback)) {
      links.push({ rel: 'alternate', hreflang: 'x-default', href: new URL(pathFor(fallback), site).href });
    }
  }
  return links;
}

type SeoLinks = ReturnType<typeof getSeoLinks>;

export function formatSeoLinks(links: SeoLinks) {
  return links
    .map(({ rel, href, hreflang }) => {
      const attr = hreflang ? ` hreflang="${escapeHtml(hreflang)}"` : '';
      return `<link rel="${rel}"${attr} href="${escapeHtml(href)}">`;
    })
    .join('');
}

export function updateSeoLinks(links: SeoLinks) {
  document.head
    .querySelectorAll('link[rel="canonical"],link[rel="alternate"][hreflang]')
    .forEach((link) => link.remove());
  for (const { rel, href, hreflang } of links) {
    const link = document.createElement('link');
    link.rel = rel;
    link.href = href;
    if (hreflang) link.hreflang = hreflang;
    document.head.append(link);
  }
}
