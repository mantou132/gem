# Utilities

Gemkit auto-imports `htmlTemplate` and `revalidatePath`.
Import `sitemap`, `formatTitle` and types from `@mantou/gemkit`.

## htmlTemplate

Render a trusted HTML string as a static Gem template. Gem renders custom elements in the markup on the
server and hydrates them in the browser. The string has no dynamic bindings. Pass only HTML you trust
because `htmlTemplate` does not sanitize it.

```ts
const content = htmlTemplate('<article><h2>Gemkit</h2></article>');
```

## sitemap

Return an XML `Response` from a custom sitemap endpoint. Import `sitemap` from `@mantou/gemkit`.
It accepts an iterable of absolute URL strings or `SitemapEntry` objects and an optional `ResponseInit`.
Each URL appears once.

```ts
// src/pages/sitemap.xml.server.ts
import { sitemap } from '@mantou/gemkit';

export const GET = () => sitemap([
  'https://example.com/',
  { url: 'https://example.com/blog', lastmod: '2026-01-01' },
]);
```

`SitemapEntry` requires `url` and accepts `lastmod` (a string or `Date`), `changefreq` and `priority`.
For static hosting, use [build-time sitemap generation](./001-config.md#sitemap).

## revalidatePath

```ts
revalidatePath(pathname: string): Promise<void>;
```

Clears the ISR cache of a page on the server, so the next request rerenders it. `pathname` includes the
language prefix. There is no cache in development or on a static host.

See [ISR on managed platforms](../guide/014-platforms.md#isr) for cache invalidation limits.

## Jsonify

```ts
type Jsonify<T>;
```

The type after `JSON.stringify` and parsing back. Values with `toJSON` (such as `Date`) use its result, object fields
holding `undefined`, functions or symbols are dropped, and such array items become `null`. The `ServerData` of
routes uses it, see [Param types](../guide/001-routing.md#param-types).

## formatTitle

```ts
formatTitle(title: string | undefined, { title, titleTemplate }: TitleOptions): string;
```

Applies the site title and title template, the same way Gemkit does.

## TitleOptions

```ts
interface TitleOptions {
  title?: string;
  titleTemplate?: string;
}
```
