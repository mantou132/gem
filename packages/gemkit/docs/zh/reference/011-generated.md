# 生成的模块

启动开发服务器、构建项目或运行 [`gemkit sync`](./003-cli.md#gemkit-sync) 时，Gemkit 会根据项目文件生成这些模块。`i18n` 和 `apis` 会自动导入，其他成员需手动导入。

## $gemkit/links

从这个模块导入 `path` 和 `routes` 来生成[页面链接](../guide/001-routing.md#页面链接)，无需加载目标页面模块。
`routes` 的键是页面路径模板。`path` 检查参数名，返回不带语言前缀的路径。

```ts
import { path, routes } from '$gemkit/links';

path('/about'); // /about
path('/blog/:slug', { slug: 'a b' }); // /blog/a%20b
path('/docs/*', { rest: 'guide/start' }); // /docs/guide/start
html`<gem-link .route=${routes['/about']}>About</gem-link>`;
```

示例对应 `src/pages` 下的 `about.ts`、`blog/[slug].ts` 和 `docs/[...rest].ts`。
`RoutePattern` 是所有路径模板的联合类型。`RouteParams[P]` 是模板 `P` 的参数类型，静态路由为 `never`。
捕获剩余路径的参数保留斜杠。

## $gemkit/i18n

| 导出                    | 类型                                      |
| ----------------------- | ----------------------------------------- |
| `i18n`                  | `I18n<typeof defaultMessages>`            |
| `languages`             | `string[]`                                |
| `defaultLanguage`       | `string`                                  |
| `prefixDefaultLanguage` | `boolean`                                 |
| `localizePath`          | `(lang: string, path?: string) => string` |

没有 `locales` 目录时，`i18n` 是 `undefined`，`languages` 为空，`defaultLanguage` 是 `''`，不导出 `localizePath`。
见[国际化](../guide/009-i18n.md)。

## $gemkit/api

`apis` 根据 API 路由生成。静态路径段是属性，动态段是函数调用，最后是 HTTP 方法。
参数和结果从处理函数推导。JSON 响应会解析，其他响应返回 `Response`。响应不成功时 reject `HttpError`，
处理函数跳转时客户端导航，页面渲染后调用以 [`RedirectError`](./006-request.md#redirecterror) reject。

```ts
const likes = await apis.api.likes(slug).GET({ page: 1 });
```

`GET` 和 `DELETE` 把输入作为查询参数，字段只能是字符串、数字、布尔值或者 `undefined`（不发送），
数组、对象等字段的类型是 `never`；其他方法发送 JSON。

## 路由类型

从路由旁边的 `./<名称>.$types` 导入类型。页面和同名服务端模块共用这些类型。
例如，在 `src/pages/blog/[slug].server.ts` 中可以这样定义加载函数。

```ts
import type { Load } from './[slug].$types';

export const load = (({ params }) => ({ slug: params.slug })) satisfies Load;
```

各类路由可用的类型见[参数类型](../guide/001-routing.md#参数类型)。
