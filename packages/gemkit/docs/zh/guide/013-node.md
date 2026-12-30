# Node.js

部署整个 `dist` 目录和生产依赖。在项目根目录运行启动脚本。

```sh
npm start
```

`gemkit start` 提供 `dist/web` 的文件，其他请求使用 `dist/server` 渲染。端口、监听地址和压缩选项见 [`gemkit start`](../reference/003-cli.md#gemkit-start)。

部署在反向代理后面时设置 `ORIGIN`。`load` 中的 `url`、`Secure` cookie 和同源检查都使用它。
不设置时，origin 来自 `Host` 请求头和连接协议，在终止 TLS 的代理后面是 HTTP。

## 文件服务

- **静态文件**：`dist/web/static` 中带 hash 的文件使用 `Cache-Control: public, max-age=31536000, immutable`。
  其他文件（包括预渲染的页面和数据文件）使用 `no-cache` 和 `ETag`，部署后立即生效，没有变化时响应 304。
  支持分段请求（`Range`），例如播放视频。启动时读取 `dist/web` 中的文件列表，请求时不访问文件系统，
  所以运行时添加到 `dist/web` 的文件不会被提供。
- **压缩**：构建时把 `dist/web` 中 1 KB 以上的文本文件压缩成 `.br` 和 `.gz`，按 `Accept-Encoding` 直接提供。
  动态渲染的响应实时压缩，流式输出的页面不会被压缩缓冲。反向代理和 CDN 不需要再压缩。
  实时压缩会占用渲染的 CPU（测试中吞吐降低约 10%～20%），部署在会压缩的 CDN 或反向代理后面时，
  使用 `gemkit start --no-compress` 关闭，构建时压缩的文件仍然会使用。
  使用[部署平台](./014-platforms.md)时由平台压缩，不生成压缩文件。
- **关闭**：收到 `SIGTERM` 或 `SIGINT` 时不再接受新连接，等待进行中的请求和 `waitUntil` 的后台任务完成，
  最多等待 30 秒，超时后关闭剩余的连接。进程在没有其他任务时退出，所以应用打开的数据库连接等资源需要在
  `process.on('SIGTERM')` 中关闭。

服务端进程运行时需要 `@mantou/gemkit` 和应用依赖。在容器或者托管 Node 环境中，
安装生产依赖，并把工作目录设置为包含 `dist` 的项目根目录。

## 自定义服务器

`@mantou/gemkit/node` 的 `createApp` 返回 `gemkit start` 使用的应用，可以在自己的服务器中使用，
例如添加 WebSocket、使用多个实例共享的 ISR 存储：

```ts
// server.ts
import { createServer } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { createApp } from '@mantou/gemkit/node';

const app = await createApp({ origin: process.env.ORIGIN, isrStore: createRedisStore() });
const server = createServer(getRequestListener(app.fetch));
server.on('upgrade', handleWebSocket);
server.listen(3000);

process.on('SIGTERM', () => server.close(() => app.drain()));
```

- `app.fetch(request)` 是标准的 fetch 处理函数，和 `gemkit start` 一样提供静态文件、渲染页面并压缩响应。
  Node.js 的 `http` 服务器需要用 `@hono/node-server` 的 `getRequestListener` 转换，Express 等框架也一样。
- `app.drain()` 等待 `waitUntil` 的后台任务（例如 ISR 重新渲染）完成，关闭服务器时使用。
- `createApp` 的选项：`root` 是包含 `dist` 的目录，默认是当前目录；`origin` 和 `ORIGIN` 相同；
  `isrStore` 是 ISR 的存储，默认使用 `dist/cache` 中的文件；`compress` 为 `false` 时不实时压缩动态响应。

`isrStore` 实现 `IsrStore`，key 是页面或者数据文件的路径，例如 `/blog/index.html`：

```ts
interface IsrStore {
  /** 内容和写入时间（毫秒），没有时为 `undefined` */
  get(file: string): Promise<{ content: string; time: number } | undefined>;
  set(files: Map<string, string>): Promise<unknown>;
  delete(files: string[]): Promise<unknown>;
}
```
