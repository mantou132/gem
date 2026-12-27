# 页面

页面是 `src/pages` 中的模块，默认导出是用 `@page` 标记的 Gem 元素。
Gemkit 生成标签名，按需加载模块，并把 `params` 和 `data` 传递给元素。

```ts
// src/pages/about.ts
@page('About')
export default class extends GemElement {
  @template()
  #content = () => html`<h1>About</h1>`;
}
```

`@page` 接受一个标题字符串或者选项对象。

## 选项

| 选项     | 类型                             | 说明                                      |
| -------- | -------------------------------- | ----------------------------------------- |
| `title`  | `string \| (ctx) => string`      | 页面标题，见[标题](#标题)。               |
| `load`   | `(ctx) => data \| Promise<data>` | 渲染前加载数据，见[加载数据](#加载数据)。 |
| `meta`   | `Meta \| (ctx) => Meta`          | 页面的 `<meta>`，见[Meta](#meta)。        |
| `jsonLd` | `JsonLd \| (ctx) => JsonLd`      | 结构化数据，见 [JSON-LD](#json-ld)。      |

`title`、`load`、`meta` 和 `jsonLd` 的参数是 `{ params, data }`。`load` 的参数中 `data` 是同名 `*.server.ts`
的结果；`title`、`meta` 和 `jsonLd` 的参数中 `data` 是 `load` 的结果。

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

通常可以省略 `@page` 和 `@layout` 的泛型。TypeScript 从元素的 `params` 属性推导路由参数，
从 `load` 的返回值推导页面数据。没有 `load` 时，`title`、`meta` 和 `jsonLd` 可以从元素的 `data` 属性推导数据类型。

如果要在 `load` 中读取服务端数据，或在没有声明 `params` 属性时检查参数名，使用同名 `$types` 导出的 `RouteContext`。
它提供文件路径对应的 `params` 和服务端模块返回的 `data`。

## 页面元素

生成的路由会把下面的属性传递给页面元素：

| 属性     | 说明                                              |
| -------- | ------------------------------------------------- |
| `params` | 匹配到的路由参数，例如 `{ slug: 'hello' }`。      |
| `data`   | `load` 的结果，或者同名服务端模块 `load` 的结果。 |

使用 `@property` 声明它们，属性改变时模板才会重新渲染：

```ts
@page({ load: ({ params }) => getPost(params.slug) })
export default class extends GemElement {
  @property params!: { slug: string };
  @property data?: Post;
}
```

参数改变时（例如从 `/blog/a` 导航到 `/blog/b`），页面元素会重新创建，页面中的元素和状态都属于上一个页面，
不会被复用。只有查询参数改变，或者提交表单后重新加载数据时，页面元素会被复用，并收到新的 `data`。

## 加载数据

`load` 在服务端渲染和客户端导航时都会执行。由于同一份代码会在两个环境中运行，只能使用同构的 API，
例如 `fetch` 和 `import()`。它的结果会被转换成 JSON 输出到页面中，所以必须是 JSON 值，
不能是类实例或者函数。

只能在服务端运行的代码放在同名的 `*.server.ts` 中，它的 `load` 结果作为 `data` 传给 `load`：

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

没有提供 `load` 时，服务端模块 `load` 的结果直接作为 `data`。
- 首次请求时数据输出到 HTML 中，水合时不再请求。
- 客户端导航时请求 `<页面路径>/__data.json`。
- 预渲染时数据文件写在页面旁边。
- `load` 中跳转或者抛出 `error()` 时页面不会渲染，见[请求](./007-request.md)。

## 标题

页面 `load` 完成后设置页面标题，客户端导航时更新 `<title>`。固定标题使用字符串，
也可以根据 `params` 和 `data` 生成标题：

```ts
@page({ title: ({ data }) => data?.title || 'Untitled' })
```

网站标题和标题模板来自插件选项：

```ts
pluginGemkit({ title: 'My Site', titleTemplate: '%s | My Site' });
```

`%s` 会替换成页面标题。页面没有标题时使用网站标题。没有设置 `title` 的页面在客户端导航时不会改变标题。

## Meta

`meta` 返回一个对象，值是字符串或者 `undefined`。包含 `:` 的 key（例如 `og:image`）输出为
`<meta property>`，其他输出为 `<meta name>`，值为 `undefined` 时跳过。

```ts
@page({
  meta: ({ data }) => ({
    description: data?.summary,
    'og:image': data?.cover,
  }),
})
```

布局和页面的 meta 会合并，内层的路由覆盖同名的 key。根布局适合设置全站默认值。

服务端会把页面的 meta 追加到 `<head>` 中。客户端导航时 Gemkit 移除之前的页面 meta，再添加新的。
不要在 `src/index.html` 中重复相同的 `<meta>`，页面中的 meta 是追加的，不会替换它。

## JSON-LD

布局和页面都可以通过 `jsonLd` 提供结构化数据。可以传入对象、对象数组，或返回这些值的同步或异步函数。
返回 `undefined` 时跳过这一层。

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

Gemkit 按从外层布局到页面的顺序，在 `<head>` 中为每层输出独立的 `<script type="application/ld+json">`。
客户端导航时只更新 Gemkit 生成的标签，保留 HTML 模板中的结构化数据。

## 动态路径

要预渲染动态路由，在页面同名的 `*.server.ts` 中导出 `paths`。已有项目请将 `@page` 中的 `paths` 函数移到该文件。

```ts
// src/pages/blog/[slug].server.ts
export function paths() {
  return [{ slug: 'hello' }, { slug: 'world' }];
}
```

默认按语言分别调用 `paths({ lang })`，不同语言可以有不同数量的页面。
设置 `localePrefix = false` 时只用默认语言调用一次。

静态路由总是会预渲染。没有 `paths` 的动态路由在请求时渲染，运行时需要服务器；
也可以使用 [`prerender: false`](../reference/001-config.md#prerender) 关闭整个站点的预渲染。
