import { escapeHtml } from './constants';

/** The page's `<meta>` tag outputs `property` when the key contains a colon (e.g., `og:image`), otherwise it outputs `name`. Entries with a value of `undefined` are omitted. */
export type Meta = Record<string, string | undefined>;

const getAttrName = (key: string) => (key.includes(':') ? 'property' : 'name');

const entries = (meta: Meta) =>
  Object.entries(meta).filter((entry): entry is [string, string] => entry[1] !== undefined);

/** Server outputs to `<head>` */
export const formatMeta = (meta: Meta) =>
  entries(meta)
    .map(([key, value]) => `<meta ${getAttrName(key)}="${escapeHtml(key)}" content="${escapeHtml(value)}">`)
    .join('');

let currentMeta: Meta = {};

/** First capture the server-side output markup, then update only the changed content items. */
export function updateMeta(meta: Meta) {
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
