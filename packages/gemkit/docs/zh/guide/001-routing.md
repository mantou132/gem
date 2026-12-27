# 路由

路由由文件系统决定。`src/pages` 中的一个文件就是一个页面，一个目录就是一段 URL，
少数特殊名称用来定义布局、动态参数和错误页面。

## 文件名

| 文件                                   | URL                |
| -------------------------------------- | ------------------ |
| `src/pages/index.ts`                   | `/`                |
| `src/pages/about.ts`                   | `/about`           |
| `src/pages/blog/index.ts`              | `/blog`            |
| `src/pages/blog/[slug].ts`             | `/blog/:slug`      |
| `src/pages/blog/[...rest].ts`          | `/blog/*`          |
| `src/pages/api/likes/[slug].server.ts` | `/api/likes/:slug` |
- `index` 对应目录路径：`blog/index.ts` 是 `/blog`，不是 `/blog/index`。
- `[name]` 匹配一段路径，通过 `params.name` 读取。
- `[...rest]` 匹配路径的剩余部分，包括剩余的多段路径，通过 `params.rest` 读取，例如 `/blog/a/b` 是 `'a/b'`。
- 页面模块可以是 `.js`、`.mjs`、`.cjs`、`.ts`、`.mts` 或 `.cts`。
- 名称以 `_` 或 `.` 开头的文件和目录不是页面，用来放 `_layout.ts`、`_error.ts` 等特殊文件，
  或者被页面导入的模块。测试文件（`*.test.*`、`*.spec.*`）和类型声明文件也会被忽略。
- 服务端同时接受 `/about` 和 `/about/`。客户端导航会移除 URL 末尾的 `/`，不重新渲染。

动态参数和通配路由只有在路径已知时才会预渲染，见[动态路径](./002-pages.md#动态路径)。

## 页面链接

`gemkit sync` 和开发服务根据页面文件生成 `$gemkit/links`。输入路径时编辑器会提示可用页面，
改名或删除页面后，类型检查能找出失效的链接。导入链接不会加载目标页面。

```ts
import { path, routes } from '$gemkit/links';

html`<gem-link .route=${routes['/about']}>关于</gem-link>`;
html`<gem-link .path=${path('/blog/:slug', { slug })}>文章</gem-link>`;
history.push({ path: path('/blog/*', { rest: 'a/b' }) });
```

`routes` 的键是去掉路由分组的页面路径模板，可以用
`createPath(routes['/blog/:slug'].pattern, { slug })` 填入已编码的参数，也可以用
`matchPath(routes['/blog/:slug'].pattern, pathname)` 匹配路径。
`path` 检查参数名，普通参数使用 `encodeURIComponent` 编码，`[...rest]` 的值原样保留。
静态页面直接使用 `path('/about')`。返回的路径不含语言前缀。

## 布局

目录中可以包含 `_layout.ts`。默认导出是用 `@layout` 标记的 Gem 元素，在子路由的位置渲染
`<gemkit-outlet>`：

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

布局可以嵌套。`src/pages/_layout.ts` 是根布局，`src/pages/blog/_layout.ts` 包裹 `/blog` 下的内容。
布局本身不是路由，没有 URL。

在共享同一个布局的页面之间导航时，布局元素会被保留，只有子 outlet 改变，
所以布局中的滚动位置、展开的菜单等状态不会丢失。见[布局](./003-layouts.md)。

### 路由分组

名称是 `(name)` 的目录是路由分组，不是 URL 的一部分。分组中的 `_layout.ts` 只包裹分组中的页面，
这样不同的页面可以使用不同的布局，而不需要共同的路径前缀：

```
src/pages/
├─ (marketing)/
│  ├─ _layout.ts       # 包裹 /about 和 /pricing
│  ├─ about.ts         # /about
│  └─ pricing.ts       # /pricing
└─ (app)/
   ├─ _layout.ts       # 包裹 /settings
   ├─ _layout.server.ts
   └─ settings.ts      # /settings
```

分组的布局也可以在服务端模块中导出 [`ssr = false`](./010-rendering.md#只在客户端渲染)，
让其中的页面只在客户端渲染，而其他页面仍然在服务端渲染。不同分组中的页面路径不能相同。

## 错误页面

`src/pages/_error.ts` 是错误页面，也是没有匹配的路径的 404 页面：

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

它没有 URL 模式，也没有服务端模块。它渲染在出错的页面或者布局的位置，请求保留原来的 URL：
- `load` 或者 `actions` 出错时，它渲染在出错路由的位置，外层布局保留
- 没有匹配的路径时渲染为 404 页面
- 意外错误的状态码是 `500`，生产环境中的信息是 `Internal Error`

`error()`、`notFound()` 和 `handleError` 见[错误和跳转](./007-request.md#错误和跳转)。

## 路由优先级

多个路由匹配同一个路径时，更具体的路由优先。每个布局中的路由按段排序：
1. 静态段
2. 动态段（`:name`）
3. 缺少的段，所以 `/` 在 `/*` 之前
4. 通配段（`*`）

例如 `/blog/new` 优先于 `/blog/[slug]`，`/blog` 优先于 `/blog/[...rest]`。

## 页面模块和服务端模块

页面模块和同名的 `*.server.ts` 是一对，文件名和路由都相同：

```
src/pages/blog/[slug].ts
src/pages/blog/[slug].server.ts
```

服务端模块只在服务端加载，客户端代码导入它会导致构建失败。

没有同名页面模块的 `*.server.ts` 是 [API 路由](./006-api-routes.md)。它和页面的路径相同时构建会报错。

## 参数类型

Gemkit 为每个页面、布局和 API 路由生成参数类型，文件名后加上 `.$types` 导入：

```ts
// src/pages/blog/[slug].server.ts
import type { ServerContext } from './[slug].$types';

export async function load({ params }: ServerContext) {
  return getPost(params.slug); // `params` 是 `{ slug: string }`
}
```

```ts
// src/pages/blog/[slug].ts
import type { Params, ServerData } from './[slug].$types';

@page()
export default class extends GemElement {
  @property params?: Params;
  @property data?: ServerData; // `[slug].server.ts` 中 `load` 的结果
}
```

| 类型            | 说明                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `Params`        | 路由参数，来自文件路径，`[...path]` 也是 `string`；布局的不包括子路由的部分。                                                   |
| `ServerContext` | `@mantou/gemkit` 的 `ServerContext<Params>`，`load`、`actions` 和 API 路由处理函数的参数。                                      |
| `ServerData`    | 服务端 `load` 的结果转换成 JSON 后的类型（见 [`Jsonify`](../reference/002-api.md#jsonify)），没有时是 `undefined`。页面和布局。 |
| `RouteContext`  | 页面和布局 `load` 的参数，等同于 `RouteContext<Params, ServerData>`。                                                           |
| `Load`          | 服务端模块的 `load`。页面和布局。                                                                                               |
| `Actions`       | 服务端模块的 `actions`。页面和布局。                                                                                            |
| `FormActions`   | 表单可以提交到的 actions，包括上层布局的，`formActions<FormActions>()`。页面和布局。                                            |
| `Paths`         | 预渲染的参数列表 `paths`。页面。                                                                                                |
| `Handler`       | API 路由的处理函数。API 路由。                                                                                                  |

`Load`、`Actions`、`Paths` 和 `Handler` 配合 `satisfies` 使用，参数不用再写类型，返回值的类型不变，
所以 `formActions`、`$gemkit/api` 和 `ServerData` 仍然能推导出结果的类型：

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
// `endpoint` 的处理函数的 `ctx` 也由 `satisfies` 推导
export const POST = endpoint(schema, ({ params }, { count }) =>
  addLikes(params.slug, count),
) satisfies Handler;
```

- 页面模块和同名的 `*.server.ts` 使用同一个 `<名称>.$types`，`_layout.ts` 是 `./_layout.$types`。
- 文件或者参数改名后类型随之改变，没有改的代码会出现类型错误。
- 函数声明（`export async function load`）不能使用 `satisfies`，给参数写上 `ServerContext`。

类型文件生成在 `.gemkit/types` 中，通过 `.gemkit/tsconfig.json` 的 `rootDirs` 和源码目录合并，
所以项目的 tsconfig 需要继承它，并且不能设置自己的 `rootDirs`。只使用 `import type` 导入，构建时会被移除。

## 应用文件

除了 `pages` 和 `locales`，这些可选文件用来配置应用：

| 文件                | 用途                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `src/app.ts`        | 在路由之前导入，用来设置全局样式、store 等。                                                    |
| `src/app.server.ts` | 服务端请求的 `handle` 和 `handleError`。                                                        |
| `src/app.client.ts` | 只在客户端执行，在 `src/app.ts` 之后导入，例如注册 service worker；客户端错误的 `handleError`。 |
| `src/worker.ts`     | Cloudflare Worker 的其他导出，见[部署](./011-deploy.md#cloudflare)。                            |
| `src/index.html`    | 自定义 HTML 模板。                                                                              |
| `src/elements/*.ts` | 根据 `app-*` 标签自动导入的元素（见下文）。                                                     |

Gemkit 自动更新或补充 `<head>` 中的 `<title>`，默认将页面插入 `</body>` 前。要指定插入位置，在模板中添加 `<!--gemkit-body-->`。

`src/elements` 中的元素可以直接在模板中使用，不需要导入。`src/elements/counter.ts` 就是
`app-counter` 元素，可以使用 [`gem.autoImport`](../reference/001-config.md#gem) 插件选项修改或者添加其他元素。
这个功能由 [unplugin-gem](https://github.com/mantou132/gem/tree/main/packages/unplugin-gem) 实现。

## 语言

语言前缀不属于页面目录树。有 `src/locales` 时，除 `localePrefix = false` 的页面外，其他页面也会出现在 `/{lang}` 下，
例如 `/zh/about`。默认语言默认没有前缀，见[国际化](./009-i18n.md)。
