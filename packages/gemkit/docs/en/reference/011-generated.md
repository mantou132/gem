# Generated modules

The dev server, build and [`gemkit sync`](./003-cli.md#gemkit-sync) generate these modules from your project.
Gemkit auto-imports `i18n` and `apis`.
Import other names explicitly.

## $gemkit/links

Import `path` and `routes` to link to [pages](../guide/001-routing.md#page-links) without loading their modules.
The keys of `routes` are page patterns. `path` checks parameter names and returns a path without a language prefix.

```ts
import { path, routes } from '$gemkit/links';

path('/about'); // /about
path('/blog/:slug', { slug: 'a b' }); // /blog/a%20b
path('/docs/*', { rest: 'guide/start' }); // /docs/guide/start
html`<gem-link .route=${routes['/about']}>About</gem-link>`;
```

These examples assume `about.ts`, `blog/[slug].ts` and `docs/[...rest].ts` in `src/pages`.
`RoutePattern` is the union of supported patterns. `RouteParams[P]` gives the parameters for pattern `P`,
or `never` for a static route. Named catch-all parameters keep their slashes.

## $gemkit/i18n

| Export                  | Type                                      |
| ----------------------- | ----------------------------------------- |
| `i18n`                  | `I18n<typeof defaultMessages>`            |
| `languages`             | `string[]`                                |
| `defaultLanguage`       | `string`                                  |
| `prefixDefaultLanguage` | `boolean`                                 |
| `localizePath`          | `(lang: string, path?: string) => string` |

Without a `locales` directory, `i18n` is `undefined`, `languages` is empty, `defaultLanguage` is
`''`, and `localizePath` is not exported. See [Internationalization](../guide/009-i18n.md).

## $gemkit/api

`apis` is generated from the API routes. Static segments are properties, dynamic segments are function
calls and HTTP methods are the final call. The input and result are inferred from the handler. A JSON
response is parsed; other responses return the `Response`. A non-OK response rejects with `HttpError`.
When the handler redirects, the client navigates and the call rejects with [`RedirectError`](./006-request.md#redirecterror)
after the page is rendered.

```ts
const likes = await apis.api.likes(slug).GET({ page: 1 });
```

`GET` and `DELETE` send the input as the query, so its fields can only be strings, numbers, booleans or
`undefined` (not sent); fields such as arrays and objects are typed `never`. Other methods send JSON.

## Route types

Import types from `./<name>.$types` next to the route. A page and its server module share the same types.
For example, `src/pages/blog/[slug].server.ts` can use the following loader.

```ts
import type { Load } from './[slug].$types';

export const load = (({ params }) => ({ slug: params.slug })) satisfies Load;
```

See [Param types](../guide/001-routing.md#param-types) for the types available to each kind of route.
