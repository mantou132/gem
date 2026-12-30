# Server modules

Export these values from the `*.server.ts` file next to a page or layout.
Use [route types](./011-generated.md#route-types) to type the handlers.

## load

```ts
export function load(ctx: ServerContext<P>): unknown | Promise<unknown>;
```

Returns JSON-serializable data. It is passed to the page or layout `load` as `data`, or used directly when
there is no `load` option. It can [`redirect`](./006-request.md#redirect), [`error`](./006-request.md#error) or [`notFound`](./006-request.md#notfound).

## paths

```ts
export function paths(ctx: { lang: string }): Params[] | Promise<Params[]>;
```

The params of the dynamic route to prerender. Export it from the page's server module. Gemkit calls it once per language by default.

## prerender

```ts
export const prerender = false;
```

Disables prerendering for the route. In a layout it applies to all pages below it.

## ssr

```ts
export const ssr = false;
```

The server doesn't run the page or layout module (it is replaced with an empty module in the server
build) and outputs an empty outlet; the client loads and renders it. The server `load` still
runs and its data is embedded in the document. In a layout it applies to all pages below it. In the root layout the whole app is
a single-page app, and `src/app.ts` also runs only on the client. It is read at build time, so it must be
the literal `export const ssr = false`. See [Rendering](../guide/010-rendering.md#client-only-rendering).

## localePrefix

```ts
export const localePrefix = false;
```

Use a single URL for all languages. A layout passes this setting to its children. Gemkit reads the literal
export at build time and calls [`paths`](#paths) only for the default language.
See [Internationalization](../guide/009-i18n.md#unprefixed-paths).

## actions

```ts
export const actions: Record<
  string,
  (ctx: ServerContext) => unknown | Promise<unknown>
>;
```

Handlers for `POST <page path>?/<name>`. The form `action="?/login"` calls `actions.login`. A submit
button with `formaction="?/logout"` calls `actions.logout` from the same form. Return a
JSON-serializable value for [`submitAction`](./007-actions.md#submitaction), or use `fail`, `redirect`, `error` and `notFound`.
In a layout they work for every page below it; the page and inner layouts override actions of the same name.

## revalidate

```ts
export const revalidate = 60;
```

Seconds for incremental static regeneration (ISR). `gemkit start` prerenders and caches the page on the first
request; once stale, it responds with the old content and rerenders in the background. When a layout and a
page both set it, the smallest value is used. See [Deploy](../guide/011-deploy.md#incremental-static-regeneration).
