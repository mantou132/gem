# 路由

用 `@page()` 定义页面，用 `@layout()` 定义共享布局。两个装饰器都会自动导入，类型从 `@mantou/gemkit` 导入。

## page

```ts
page(options?: string | PageOptions<P, D, S>): ClassDecorator
```

标记页面模块的默认导出。字符串是页面标题，等同于 `{ title: options }`。
类型参数依次是路由参数 `P`、页面数据 `D` 和服务端数据 `S`（`load` 参数中的 `data`，使用 `$types` 中的 `ServerData`）。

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

标记 `_layout.ts` 的默认导出。布局对它下面的页面生效，在页面之间导航时保留。

## PageOptions

| 选项     | 类型                                                                                         | 说明                   |
| -------- | -------------------------------------------------------------------------------------------- | ---------------------- |
| `title`  | `string \| (ctx: RouteContext<P, D>) => string \| Promise<string>`                           | 页面标题。             |
| `load`   | `(ctx: RouteContext<P, S>) => D \| Promise<D>`                                               | 渲染前的同构数据加载。 |
| `meta`   | `Meta \| (ctx: RouteContext<P, D>) => Meta \| Promise<Meta>`                                 | 页面的 `<meta>`。      |
| `jsonLd` | `JsonLd \| (ctx: RouteContext<P, D>) => JsonLd \| undefined \| Promise<JsonLd \| undefined>` | 结构化数据。           |

## LayoutOptions

布局支持 [`PageOptions`](#pageoptions) 中的 `load`、`meta` 和 `jsonLd`。标题由页面设置。

## RouteContext

```ts
interface RouteContext<P extends Params = Params, D = unknown> {
  params: P;
  data: D;
}
```

`params` 是匹配到的路由参数。`data` 是 `load` 的结果；在 `load` 自身中，它是同名服务端模块 `load` 的结果。

页面和布局的 `$types` 导出已填入类型参数的 `RouteContext`，等同于这里的 `RouteContext<Params, ServerData>`。
用它标注[页面或布局的 `load` 参数](../guide/004-server-data.md#load)。

## Meta

```ts
type Meta = Record<string, string | undefined>;
```

包含 `:` 的 key 输出为 `<meta property>`，其他的输出为 `<meta name>`。值为 `undefined` 时不输出。

## JsonLd

```ts
type JsonLdObject = Record<string, Serializable>;
type JsonLd = JsonLdObject | readonly JsonLdObject[];
```
