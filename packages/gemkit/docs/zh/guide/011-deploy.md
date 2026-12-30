# 部署概览 {#部署}

在项目根目录运行 `npm run build`。选择部署方式时，先看哪些请求需要执行服务端代码。

- <span id="静态托管">[静态托管](./012-static-hosting.md)</span>适合预渲染的网站，也支持<span id="单页应用">[单页应用](./012-static-hosting.md#单页应用)</span>和<span id="部分页面只在客户端渲染">[部分客户端渲染](./012-static-hosting.md#部分页面只在客户端渲染)</span>。
- <span id="node.js">[Node.js](./013-node.md)</span> 适合需要按请求渲染、处理表单或提供 API 的应用。可以运行 `gemkit start` 或接入<span id="自定义服务器">[自定义服务器](./013-node.md#自定义服务器)</span>。
- <span id="部署平台">[部署平台](./014-platforms.md)</span>可以用函数处理动态请求。Gemkit 内置对 <span id="vercel">[Vercel](./014-platforms.md#vercel)</span>、<span id="netlify">[Netlify](./014-platforms.md#netlify)</span> 和 <span id="cloudflare">[Cloudflare](./014-platforms.md#cloudflare)</span> 的支持，也可以编写<span id="自定义适配器">[自定义适配器](./014-platforms.md#自定义适配器)</span>。

## 构建产物

| 产物          | 内容                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------ |
| `dist/web`    | 客户端资源、预渲染的页面、`__data.json`、`__elements.json`、`404.html`，Node.js 部署时还有压缩的 `.br`、`.gz` 文件 |
| `dist/server` | 服务端产物，以及动态渲染使用的 HTML 模板                                                                           |
| `dist/cache`  | 设置了 `revalidate` 的页面，`gemkit start` 使用，见[增量静态再生成](#增量静态再生成)                               |

## 增量静态再生成

商品、文章这类页面数量很多、内容会变化，不适合全部在构建时预渲染。在服务端模块中导出 `revalidate`（秒）：

```ts
// src/pages/products/[id].server.ts
import type { ServerContext } from './[id].$types';

export const revalidate = 60;

export const paths = async () => (await getHotProducts()).map(({ id }) => ({ id }));

export async function load({ params }: ServerContext) {
  return getProduct(params.id);
}
```

- `paths` 只返回热门的页面，构建时预渲染。其他页面在 `gemkit start` 第一次请求时预渲染并缓存。
- 缓存超过 `revalidate` 秒后，先返回旧内容，在后台重新渲染，同一个页面同时只渲染一次。
- 页面、`__data.json` 和 `__elements.json` 一起缓存，客户端导航也使用缓存，不需要服务端渲染元素。
- 和预渲染的条件一样：读取请求或 cookie 的页面、带查询参数的请求不缓存。渲染结果不是 200（例如跳转、出错）时
  也不缓存，由服务端渲染。
- 修改数据后可以在 action 或者 API 路由中调用 `revalidatePath(pathname)` 清除缓存，下次请求时重新渲染。
- 缓存在 `dist/cache` 中，每次构建时清空。多个服务器实例的缓存不共享，serverless 等文件系统不可写的环境使用平台的缓存，
  见<span id="isr">[各平台的 ISR 支持](./014-platforms.md#isr)</span>。

价格、库存这类需要实时的内容，放在 API 路由中由客户端请求，或者使用按需渲染的服务端元素。

## 缓存

读取请求或 cookie、设置 cookie 的响应会带有 `Cache-Control: private, no-store`，
CDN 不会共享这些因人而异的内容。配置代理时保留这个响应头。

动态渲染的响应可以使用 [`setHeaders`](./007-request.md#响应头) 设置 `Cache-Control` 等响应头。
预渲染的文件由静态服务器或者平台提供，没有这些响应头，需要在平台中配置。

预渲染的 HTML 和 `__data.json` 是公开文件，但新的部署会替换相同路径的内容。
部署后已经打开的页面不会混用两个版本，见[重新部署](./010-rendering.md#重新部署)。
使用较短的缓存时间，或者在部署后清除缓存。`dist/web/static` 中带 hash 的资源不会改变，可以长期缓存，
`gemkit start` 会自动设置这些响应头。

## 不同环境的区别

- 开发时每次请求都渲染，并且有 HMR。
- 生产构建会预渲染页面，并启用 `process.env.GEMKIT_PRERENDER`。
- `prerender = false` 的页面、ISR、API 路由、`actions` 和按需渲染的服务端元素需要 `gemkit start`、
  [部署平台](./014-platforms.md)的函数，或者其他运行 Gemkit 处理器的服务器。
- [静态托管](./012-static-hosting.md)和 `gemkit start` 对查询参数的处理不同。
