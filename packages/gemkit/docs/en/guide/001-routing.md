# Routing

Routes are derived from the file system. A file in `src/pages` is a page, a directory adds a URL segment,
and a few special names define layouts, dynamic segments and error pages.

## File names

| File                                   | URL                |
| -------------------------------------- | ------------------ |
| `src/pages/index.ts`                   | `/`                |
| `src/pages/about.ts`                   | `/about`           |
| `src/pages/blog/index.ts`              | `/blog`            |
| `src/pages/blog/[slug].ts`             | `/blog/:slug`      |
| `src/pages/blog/[...rest].ts`          | `/blog/*`          |
| `src/pages/api/likes/[slug].server.ts` | `/api/likes/:slug` |
- `index` maps to the directory path: `blog/index.ts` is `/blog`, not `/blog/index`.
- `[name]` matches one segment and exposes it as `params.name`.
- `[...rest]` matches the rest of the path, including its remaining segments, read with `params.rest`,
  e.g. `'a/b'` for `/blog/a/b`.
- Page modules can be `.js`, `.mjs`, `.cjs`, `.ts`, `.mts` or `.cts`.
- Files and directories whose name starts with `_` or `.` are not pages. They are used for special files
  such as `_layout.ts` and `_error.ts`, or for modules that are imported by pages. Test files
  (`*.test.*`, `*.spec.*`) and declaration files are ignored too.
- The server accepts both `/about` and `/about/`. Client navigation removes the trailing slash from the
  URL without rendering again.

Dynamic segments and catch-all routes are only prerendered when their paths are known. See
[dynamic paths](./002-pages.md#dynamic-paths).

## Page links

`gemkit sync` and the dev server generate `$gemkit/links` from page files. Editors can suggest available
pages and TypeScript can flag stale links after a rename or deletion. Importing links does not load the target pages.

```ts
import { path, routes } from '$gemkit/links';

html`<gem-link .route=${routes['/about']}>About</gem-link>`;
html`<gem-link .path=${path('/blog/:slug', { slug })}>Post</gem-link>`;
history.push({ path: path('/blog/*', { rest: 'a/b' }) });
```

The keys of `routes` are page patterns without route groups. Use
`createPath(routes['/blog/:slug'].pattern, { slug })` with an already encoded slug or use
`matchPath(routes['/blog/:slug'].pattern, pathname)` to match a URL path.
`path` checks parameter names, applies `encodeURIComponent` to single segments and preserves the value of
`[...rest]` as supplied. For static pages, use `path('/about')`. The result excludes the language prefix.

## Layouts

A directory can contain `_layout.ts`. The default export is a Gem element marked with `@layout`, and it renders
`<gemkit-outlet>` where its child routes appear:

```ts
// src/pages/blog/_layout.ts
@layout()
export default class BlogLayout extends GemElement {
  @template()
  #content = () =>
    html`
      <aside>Blog</aside>
      <section><gemkit-outlet></gemkit-outlet></section>
    `;
}
```

Layouts can be nested. `src/pages/_layout.ts` is the root layout; `src/pages/blog/_layout.ts` wraps
everything under `/blog`. A layout is not a route by itself and has no URL.

When navigating between pages that share a layout, the layout element is kept. Only the child outlet changes,
so scroll position, open menus and other state in the layout survive. See [Layouts](./003-layouts.md).

### Route groups

A directory named `(name)` is a route group and is not part of the URL. A `_layout.ts` in a group only wraps
the pages in that group, so pages can use different layouts without sharing a path prefix:

```
src/pages/
├─ (marketing)/
│  ├─ _layout.ts       # wraps /about and /pricing
│  ├─ about.ts         # /about
│  └─ pricing.ts       # /pricing
└─ (app)/
   ├─ _layout.ts       # wraps /settings
   ├─ _layout.server.ts
   └─ settings.ts      # /settings
```

A group's layout can also export [`ssr = false`](./010-rendering.md#client-only-rendering) from its server
module, so its pages render only on the client while other pages still render on the server. Pages in
different groups can't have the same path.

## Error page

`src/pages/_error.ts` is the error page and the 404 page of unmatched paths:

```ts
// src/pages/_error.ts
import type { ErrorData } from '@mantou/gemkit';

@page({ title: ({ data }) => `Error ${data.status}` })
export default class ErrorPage extends GemElement {
  @property data?: ErrorData;

  @template()
  #content = () => html`<h1>${this.data?.status}</h1><p>${this.data?.message}</p>`;
}
```

It has no URL pattern and no server module. It is rendered in place of the failed page or layout,
and the request keeps the original URL:
- errors thrown by `load` or `actions` render it at the position of the route that failed, outer layouts stay
- unmatched paths render it as a 404 page
- unexpected errors use the status `500`; in production the message is `Internal Error`

See [Errors and redirects](./007-request.md#errors-and-redirects) for `error()`, `notFound()` and `handleError`.

## Route priority

When several routes match a path, the more specific one wins. In each layout, routes are sorted by segment:
1. static segments
2. dynamic segments (`:name`)
3. missing segments, so `/` is before `/*`
4. catch-all segments (`*`)

For example `/blog/new` wins over `/blog/[slug]`, and `/blog` wins over `/blog/[...rest]`.

## Page modules and server modules

A page module and its `*.server.ts` sibling are a pair. They have the same base name and route:

```
src/pages/blog/[slug].ts
src/pages/blog/[slug].server.ts
```

The server module is only loaded on the server. Importing it from client code fails the build.

A `*.server.ts` without a page module is an [API route](./006-api-routes.md) instead. The build fails when it has the
same path as a page.

## Param types

Gemkit generates param types for every page, layout and API route. Import them from the file name plus `.$types`:

```ts
// src/pages/blog/[slug].server.ts
import type { ServerContext } from './[slug].$types';

export async function load({ params }: ServerContext) {
  return getPost(params.slug); // `params` is `{ slug: string }`
}
```

```ts
// src/pages/blog/[slug].ts
import type { Params, ServerData } from './[slug].$types';

@page()
export default class extends GemElement {
  @property params?: Params;
  @property data?: ServerData; // the result of `load` in `[slug].server.ts`
}
```

| Type            | Description                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Params`        | Route params from the file path, `[...path]` is a `string` too; a layout's don't include the parts of its child routes.                           |
| `ServerContext` | `ServerContext<Params>` from `@mantou/gemkit`, the parameter of `load`, `actions` and API route handlers.                                         |
| `ServerData`    | The result of the server `load` converted to JSON (see [`Jsonify`](../reference/002-api.md#jsonify)), `undefined` without one. Pages and layouts. |
| `RouteContext`  | Input to a page or layout `load`, equivalent to `RouteContext<Params, ServerData>`.                                                               |
| `Load`          | `load` of the server module. Pages and layouts.                                                                                                   |
| `Actions`       | `actions` of the server module. Pages and layouts.                                                                                                |
| `FormActions`   | The actions forms can submit to, including the parent layouts', `formActions<FormActions>()`. Pages and layouts.                                  |
| `Paths`         | `paths`, the params to prerender. Pages.                                                                                                          |
| `Handler`       | An API route handler. API routes.                                                                                                                 |

Use `Load`, `Actions`, `Paths` and `Handler` with `satisfies`: parameters don't need type annotations and the
return types are kept, so `formActions`, `$gemkit/api` and `ServerData` still infer the result types:

```ts
// src/pages/guestbook.server.ts
import type { Actions } from './guestbook.$types';

export const actions = {
  sign: async ({ request, cookies }) => {
    // ...
  },
} satisfies Actions;
```

```ts
// src/pages/api/likes/[slug].server.ts
import type { Handler } from './[slug].$types';

export const GET = (({ params }) => ({ likes: getLikes(params.slug) })) satisfies Handler;
// `satisfies` also infers `ctx` of an `endpoint` handler
export const POST = endpoint(schema, ({ params }, { count }) =>
  addLikes(params.slug, count),
) satisfies Handler;
```

- A page module and its `*.server.ts` share the same `<name>.$types`, `_layout.ts` uses `./_layout.$types`.
- When a file or param is renamed the types change with it, so code that wasn't updated fails type checking.
- Function declarations (`export async function load`) can't use `satisfies`, annotate the parameter with
  `ServerContext`.

The type files are generated in `.gemkit/types` and merged with the source directory through `rootDirs` in
`.gemkit/tsconfig.json`, so the project tsconfig must extend it and must not set its own `rootDirs`. Import them with
`import type` only, they are removed by the build.

## App files

Besides `pages` and `locales`, these optional files configure the app:

| File                | Purpose                                                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `src/app.ts`        | Imported before routes, for global styles, stores and other setup.                                                               |
| `src/app.server.ts` | `handle` and `handleError` for server requests.                                                                                  |
| `src/app.client.ts` | Runs only on the client, imported after `src/app.ts`, for example to register a service worker; `handleError` for client errors. |
| `src/worker.ts`     | Other Cloudflare Worker exports, see [Deploy](./011-deploy.md#cloudflare).                                                       |
| `src/index.html`    | Custom HTML template.                                                                                                            |
| `src/elements/*.ts` | Elements imported automatically from `app-*` tags (see below).                                                                   |

Gemkit updates or adds `<title>` in `<head>` and inserts the page before `</body>` by default.
Use `<!--gemkit-body-->` in the template to choose a different insertion point.

Elements in `src/elements` can be used in templates without importing them. `src/elements/counter.ts`
is the element `app-counter`; change it or add other elements with the
[`gem.autoImport`](../reference/001-config.md#gem) plugin option. This is implemented by
[unplugin-gem](https://github.com/mantou132/gem/tree/main/packages/unplugin-gem).

## Languages

Language prefixes are not part of the page tree. With locales in `src/locales`, all pages except those with
`localePrefix = false` are also available under `/{lang}`, for example `/zh/about`. The default language has no prefix by default.
See [Internationalization](./009-i18n.md).
