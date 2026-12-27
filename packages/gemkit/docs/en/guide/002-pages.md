# Pages

A page is a module in `src/pages` whose default export is a Gem element marked with `@page`.
Gemkit generates the tag name, loads the module on demand and passes `params` and `data` to the element.

```ts
// src/pages/about.ts
@page('About')
export default class extends GemElement {
  @template()
  #content = () => html`<h1>About</h1>`;
}
```

`@page` accepts a title string or an options object.

## Options

| Option   | Type                             | Description                                    |
| -------- | -------------------------------- | ---------------------------------------------- |
| `title`  | `string \| (ctx) => string`      | The page title, see [Title](#title).           |
| `load`   | `(ctx) => data \| Promise<data>` | Load data before rendering, see [Load](#load). |
| `meta`   | `Meta \| (ctx) => Meta`          | `<meta>` tags of the page, see [Meta](#meta).  |
| `jsonLd` | `JsonLd \| (ctx) => JsonLd`      | Structured data, see [JSON-LD](#json-ld).      |

The context of `title`, `load`, `meta` and `jsonLd` is `{ params, data }`. For `load`, `data` is the result of the
sibling `*.server.ts`; for `title`, `meta` and `jsonLd`, `data` is the result of `load`.

```ts
// src/pages/blog/[slug].ts
import type { RouteContext } from './[slug].$types';

interface Post {
  slug: string;
  title: string;
  summary?: string;
  cover?: string;
}

@page({
  load: ({ params }: RouteContext) => getPost(params.slug),
  title: ({ data }) => data?.title || 'Not Found',
  meta: ({ data }) => ({ description: data?.summary, 'og:image': data?.cover }),
})
export default class extends GemElement {
  @property data?: Post;

  @template()
  #content = () => html`<h1>${this.data?.title}</h1>`;
}
```

You can usually omit type arguments on `@page` and `@layout`. TypeScript infers route parameters from
the element's `params` property and page data from the return value of `load`. Without a loader,
`title`, `meta` and `jsonLd` can infer the data type from the element's `data` property.

Use `RouteContext` from the sibling `$types` module to read typed server data in `load` or check
parameter names without declaring a `params` property. It combines the file's route parameters
with the server loader result.

## Page element

The generated route passes the following properties to the page element:

| Property | Description                                                    |
| -------- | -------------------------------------------------------------- |
| `params` | The matched route parameters, for example `{ slug: 'hello' }`. |
| `data`   | The result of `load`, or of the sibling server module `load`.  |

Declare them with `@property` so the template re-renders when they change:

```ts
@page({ load: ({ params }) => getPost(params.slug) })
export default class extends GemElement {
  @property params!: { slug: string };
  @property data?: Post;
}
```

When the params change, for example when navigating from `/blog/a` to `/blog/b`, the page element is
recreated. Elements and state inside the page belong to the old page and are not reused. When only the
query changes or the data is reloaded after a form submission, the page element is reused and receives
the new `data`.

## Load

`load` runs on the server and on client-side navigation. It must use isomorphic APIs, such as `fetch` and
`import()`, because the same code runs in both environments. Its result is serialized to JSON and embedded
into the document, so it must be a JSON value, not a class instance or a function.

Server-only code belongs in the sibling `*.server.ts`, whose `load` result is passed to `load` as `data`:

```ts
// src/pages/blog/[slug].ts
import type { RouteContext } from './[slug].$types';

@page({
  load: ({ data }: RouteContext) => parseMarkdown(data.markdown),
})
export default class extends GemElement {}
```

```ts
// src/pages/blog/[slug].server.ts
import { readFile } from 'node:fs/promises';

import type { ServerContext } from './[slug].$types';

export async function load({ params }: ServerContext) {
  return { markdown: await readFile(`content/${params.slug}.md`, 'utf8') };
}
```

If `load` is not provided, the result of the server module `load` is used directly as `data`.
- On the first request the data is embedded into the HTML, so hydration does not fetch it again.
- On client navigation Gemkit fetches `<page path>/__data.json`.
- When prerendering, the data file is written next to the page.
- If `load` redirects or throws `error()`, the page is not rendered; see [Request](./007-request.md).

## Title

The page title is set after the page `load` finishes, and the `<title>` is updated on client navigation.
Use a string for a fixed title, or a function to build it from `params` and `data`:

```ts
@page({ title: ({ data }) => data?.title || 'Untitled' })
```

The site title and title template come from the plugin options:

```ts
pluginGemkit({ title: 'My Site', titleTemplate: '%s | My Site' });
```

`%s` is replaced by the page title. If the page has no title, the site title is used. A page without a
`title` option does not change the title on client navigation.

## Meta

`meta` returns an object whose values are strings or `undefined`. Keys containing `:` (for example
`og:image`) are rendered as `<meta property>`, others as `<meta name>`. `undefined` values are skipped.

```ts
@page({
  meta: ({ data }) => ({
    description: data?.summary,
    'og:image': data?.cover,
  }),
})
```

Metas of layouts and the page are merged, and inner routes override the same key. The root layout is a good
place for site-wide defaults.

On the server the page metas are appended to `<head>`. On client navigation Gemkit removes the previous
page metas and adds the new ones. Don't repeat the same `<meta>` in `src/index.html`: the page one is added,
not replacing it.

## JSON-LD

Use `jsonLd` on layouts and pages to provide structured data. Pass an object, an array of objects,
or a synchronous or asynchronous function returning either. Return `undefined` to skip a layer.

```ts
@page<{ slug: string }, Post>({
  load: ({ params }) => getPost(params.slug),
  jsonLd: ({ data }) => ({
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: data.title,
  }),
})
```

Gemkit adds one `<script type="application/ld+json">` to `<head>` per layer, from the outermost layout
to the page. Client navigation updates only Gemkit's scripts and preserves JSON-LD in the HTML template.

## Dynamic paths

To prerender a dynamic route, export `paths` from the page's sibling `*.server.ts` file.
If your project uses the former `@page` option, move the function to that file.

```ts
// src/pages/blog/[slug].server.ts
export function paths() {
  return [{ slug: 'hello' }, { slug: 'world' }];
}
```

By default, Gemkit calls `paths({ lang })` for each language, so languages can have different pages.
With `localePrefix = false`, it calls `paths` once with the default language.

Static routes are always prerendered. A dynamic route without `paths` is rendered on demand and needs a
server at runtime, or you can set [`prerender: false`](../reference/001-config.md#prerender) to disable
prerendering for the whole site.
