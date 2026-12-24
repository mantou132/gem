const escapeXml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

export interface SitemapEntry {
  url: string;
  lastmod?: string | Date;
  changefreq?: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
  priority?: number;
}

export interface SitemapIndexEntry {
  url: string;
  lastmod?: string | Date;
}

const XML_TYPE = 'application/xml; charset=utf-8';

const formatLastmod = (value: string | Date) => (value instanceof Date ? value.toISOString() : value);

/** 生成标准 `sitemap.xml` 字符串，重复 URL 会自动去重 */
export function formatSitemap(entries: Iterable<string | SitemapEntry>): string {
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const item of entries) {
    const entry = typeof item === 'string' ? { url: item } : item;
    if (seen.has(entry.url)) continue;
    seen.add(entry.url);
    const parts = [`<loc>${escapeXml(entry.url)}</loc>`];
    if (entry.lastmod !== undefined) parts.push(`<lastmod>${escapeXml(formatLastmod(entry.lastmod))}</lastmod>`);
    if (entry.changefreq) parts.push(`<changefreq>${escapeXml(entry.changefreq)}</changefreq>`);
    if (entry.priority !== undefined) parts.push(`<priority>${entry.priority}</priority>`);
    rows.push(`  <url>${parts.join('')}</url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join('\n')}\n</urlset>\n`;
}

/** 生成分片用的 `sitemapindex` XML 字符串，适用于动态页面超过 50,000 条的大型站点 */
export function formatSitemapIndex(entries: Iterable<string | SitemapIndexEntry>): string {
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const item of entries) {
    const entry = typeof item === 'string' ? { url: item } : item;
    if (seen.has(entry.url)) continue;
    seen.add(entry.url);
    const parts = [`<loc>${escapeXml(entry.url)}</loc>`];
    if (entry.lastmod !== undefined) parts.push(`<lastmod>${escapeXml(formatLastmod(entry.lastmod))}</lastmod>`);
    rows.push(`  <sitemap>${parts.join('')}</sitemap>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join('\n')}\n</sitemapindex>\n`;
}

const xmlResponse = (body: string, init?: ResponseInit) => {
  const headers = new Headers(init?.headers);
  if (!headers.has('content-type')) headers.set('content-type', XML_TYPE);
  return new Response(body, { ...init, headers });
};

/** 在自定义 `sitemap.xml.server.ts` 中返回 `sitemap.xml` 响应 */
export const sitemap = (entries: Iterable<string | SitemapEntry>, init?: ResponseInit) =>
  xmlResponse(formatSitemap(entries), init);

/** 在自定义 `sitemap.xml.server.ts` 中返回分片索引 `sitemapindex` 响应 */
export const sitemapIndex = (entries: Iterable<string | SitemapIndexEntry>, init?: ResponseInit) =>
  xmlResponse(formatSitemapIndex(entries), init);
