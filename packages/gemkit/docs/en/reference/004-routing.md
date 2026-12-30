# Routing

Define pages with `@page()` and shared layouts with `@layout()`.
Both decorators are auto-imported.
Import types from `@mantou/gemkit`.

## page

```ts
page(options?: string | PageOptions<P, D, S>): ClassDecorator
```

Marks the default export of a page module. A string is the page title, the same as `{ title: options }`.
The type parameters are the route params `P`, the page data `D` and the server data `S` (the `data` argument of `load`, use `ServerData` from `$types`).

```ts
@page({ load: ({ params }) => getPost(params.slug) })
export default class PostPage extends GemElement {
  @property params!: { slug: string };
  @property data?: Post;
}
```

## layout

```ts
layout(options?: LayoutOptions<P, D, S>): ClassDecorator
```

Marks the default export of `_layout.ts`. A layout applies to the pages below it and is kept while
navigating between them.

## PageOptions

| Option   | Type                                                                                         | Description                               |
| -------- | -------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `title`  | `string \| (ctx: RouteContext<P, D>) => string \| Promise<string>`                           | The page title.                           |
| `load`   | `(ctx: RouteContext<P, S>) => D \| Promise<D>`                                               | Isomorphic data loading before rendering. |
| `meta`   | `Meta \| (ctx: RouteContext<P, D>) => Meta \| Promise<Meta>`                                 | `<meta>` tags of the page.                |
| `jsonLd` | `JsonLd \| (ctx: RouteContext<P, D>) => JsonLd \| undefined \| Promise<JsonLd \| undefined>` | Structured data.                          |

## LayoutOptions

A layout accepts the [`PageOptions`](#pageoptions) fields `load`, `meta` and `jsonLd`.
The page sets the title.

## RouteContext

```ts
interface RouteContext<P extends Params = Params, D = unknown> {
  params: P;
  data: D;
}
```

`params` are the matched route parameters. `data` is the result of `load`; for `load` itself, it is the
result of the sibling server module `load`.

For pages and layouts, the generated `$types` module exports `RouteContext` as an alias for
`RouteContext<Params, ServerData>`. Use it for the [page or layout loader input](../guide/004-server-data.md#load).

## Meta

```ts
type Meta = Record<string, string | undefined>;
```

Keys containing `:` become `<meta property>`, others `<meta name>`. `undefined` values are skipped.

## JsonLd

```ts
type JsonLdObject = Record<string, Serializable>;
type JsonLd = JsonLdObject | readonly JsonLdObject[];
```
