# 部署平台

在 Vercel、Netlify 和 Cloudflare 上构建时，Gemkit 识别出平台，输出平台需要的文件，不需要服务器。
也可以用 [`adapter`](../reference/001-config.md#adapter) 指定平台，例如 `adapter: cloudflare()`。
预渲染的文件由平台作为静态文件提供，其他请求（不能预渲染的页面、API 路由、`actions`、按需渲染的服务端元素）
由平台的函数处理。

| 平台       | 输出                                      | ISR                     |
| ---------- | ----------------------------------------- | ----------------------- |
| Vercel     | `.vercel/output`（Build Output API）      | Vercel 的 CDN 缓存      |
| Netlify    | `.netlify/v1/functions`                   | Netlify 的持久 CDN 缓存 |
| Cloudflare | `dist/cloudflare/index.js`（Worker 入口） | 绑定的 KV               |

## Vercel

构建命令是 `npm run build`，不需要其他配置。函数使用 Node.js 运行时。

## Netlify

在 `netlify.toml` 中设置静态文件目录：

```toml
[build]
  command = "npm run build"
  publish = "dist/web"
```

## Cloudflare

部署到 Workers，静态文件使用 Workers Static Assets。在项目根目录添加 `wrangler.jsonc`：

```jsonc
{
  "name": "my-app",
  "main": "dist/cloudflare/index.js",
  "compatibility_date": "2026-03-01",
  // gem-ssr 使用 `AsyncLocalStorage` 隔离每个请求的状态
  "compatibility_flags": ["nodejs_compat"],
  // Gemkit 的路径没有末尾的 `/`
  "assets": { "directory": "dist/web", "html_handling": "drop-trailing-slash" },
  // 可选，ISR 使用的 KV
  "kv_namespaces": [{ "binding": "GEMKIT_CACHE", "id": "<namespace id>" }]
}
```

然后执行 `npm run build` 和 `npx wrangler deploy`。Worker 中没有文件系统，服务端代码不能在运行时读取项目中的文件，
需要在构建时读取（例如预渲染），或者打包到代码中。

Worker 的 `env`（KV、D1、AI、Vectorize 等绑定）和 `ctx` 通过 [`platform`](./007-request.md#平台) 传给
`handle`、`load`、`actions`、API 路由和服务端元素。

Worker 的其他导出写在 `src/worker.ts` 中，构建时合并到 Worker 入口：
- 默认导出的处理函数（例如 `scheduled`、`queue`）合并到 Worker 的默认导出，`fetch` 由 Gemkit 处理。
- 其他导出（例如 Durable Object、Workflow 类）原样导出，在 `wrangler.jsonc` 中绑定。

```ts
// src/worker.ts
import { DurableObject } from 'cloudflare:workers';

export class Counter extends DurableObject {
  async increment() {
    const value = ((await this.ctx.storage.get<number>('value')) || 0) + 1;
    await this.ctx.storage.put('value', value);
    return value;
  }
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(cleanup(env));
  },
} satisfies ExportedHandler<Env>;
```

`src/worker.ts` 由 Wrangler 打包，不经过 Rsbuild，所以可以导入 `cloudflare:workers`，但没有 Gem 的编译和自动导入，
也和应用的服务端代码是不同的模块实例。

## ISR

- Vercel 和 Netlify 由 CDN 缓存设置了 `revalidate` 的页面：响应带有 `stale-while-revalidate` 的 CDN 缓存头，
  过期后 CDN 先返回旧内容，在后台请求函数重新渲染。`revalidatePath` 不能清除 CDN 缓存，页面在过期后更新。
- Cloudflare 绑定了 `GEMKIT_CACHE` KV 时，和 `gemkit start` 一样缓存页面和数据文件，在 `waitUntil` 中重新渲染。
  没有绑定时每次请求都渲染。

## 自定义适配器

其他平台可以实现 `GemkitAdapter`，由两部分组成：
- `runtime`：运行时模块（包名或者绝对路径），服务端构建时打包。导出 `createHandler(renderer, template)`，
  返回平台需要的处理函数。`renderer` 是服务端构建创建的渲染器，原样传给 `@mantou/gemkit/handler` 的 `createFetchHandler`，
  它处理页面、数据、表单、服务端元素和 API 路由的请求，参数提供平台的差异：
  `readStatic`（读取预渲染的文件，平台优先提供静态文件时不需要）、`isrStore`（ISR 的存储）
  或者 `cdnCache`（ISR 使用 CDN 缓存时的响应头）。处理函数的第二个参数是平台的 [`{ env, ctx }`](./007-request.md#平台)。
  Node.js 运行时的平台可以使用 `createNodePlatform(ctx)` 创建，`env` 是 `process.env`；
  平台的请求 URL 不可信时（例如反向代理后协议总是 `http:`），使用 `withOrigin(request, origin)` 替换它的 origin。
- `write(ctx)`：构建后输出平台需要的文件。`ctx.handlerFile` 是服务端构建的函数入口，它命名导出
  `createHandler(template)`，平台的入口用 `ctx.template` 调用它。`ctx.webDir` 是需要作为静态文件提供的目录，`ctx.srcDir` 是源码目录，
  `ctx.cacheDir` 是设置了 `revalidate` 的页面在构建时预渲染的文件，平台支持时可以作为 ISR 的初始缓存。

```ts
// my-adapter/runtime.ts
import { createFetchHandler, type Renderer } from '@mantou/gemkit/handler';

export function createHandler(renderer: Renderer, template: string) {
  return createFetchHandler(renderer, template);
}
```

```ts
// my-adapter/index.ts
import fs from 'node:fs';
import path from 'node:path';
import type { GemkitAdapter } from '@mantou/gemkit/plugin';

export const myAdapter = (): GemkitAdapter => ({
  name: 'my-platform',
  runtime: 'my-adapter/runtime',
  write({ distDir, handlerFile, template }) {
    const file = path.join(distDir, 'my-platform/server.mjs');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `import { createHandler } from ${JSON.stringify(handlerFile)};\n` +
        `export default createHandler(${JSON.stringify(template)});\n`,
    );
  },
});
```

服务端产物是 CommonJS，并且没有拆分 chunk，平台可以直接运行，也可以再打包。
