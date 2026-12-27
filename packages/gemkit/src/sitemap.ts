import { escapeHtml } from './constants';

const escapeXml = (value: string) => escapeHtml(value).replaceAll('>', '&gt;').replaceAll("'", '&apos;');

export interface SitemapEntry {
  url: string;
  lastmod?: string | Date;
  changefreq?: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
  priority?: number;
}

/** Generate a standard `sitemap.xml` string with automatic deduplication of URLs. */
export function formatSitemap(entries: Iterable<string | SitemapEntry>): string {
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const item of entries) {
    const entry = typeof item === 'string' ? { url: item } : item;
    if (seen.has(entry.url)) continue;
    seen.add(entry.url);
    const parts = [`<loc>${escapeXml(entry.url)}</loc>`];
    if (entry.lastmod !== undefined) {
      const lastmod = entry.lastmod instanceof Date ? entry.lastmod.toISOString() : entry.lastmod;
      parts.push(`<lastmod>${escapeXml(lastmod)}</lastmod>`);
    }
    if (entry.changefreq) parts.push(`<changefreq>${escapeXml(entry.changefreq)}</changefreq>`);
    if (entry.priority !== undefined) parts.push(`<priority>${entry.priority}</priority>`);
    rows.push(`  <url>${parts.join('')}</url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join('\n')}\n</urlset>\n`;
}

/** Return a `sitemap.xml` response in the custom `sitemap.xml.server.ts` file. */
export function sitemap(entries: Iterable<string | SitemapEntry>, init?: ResponseInit) {
  const headers = new Headers(init?.headers);
  if (!headers.has('content-type')) headers.set('content-type', 'application/xml; charset=utf-8');
  return new Response(formatSitemap(entries), { ...init, headers });
}
