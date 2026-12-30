# Platforms

When building on Vercel, Netlify or Cloudflare, Gemkit detects the platform and writes the files it needs,
no server required. The platform can also be set with [`adapter`](../reference/001-config.md#adapter), such as `adapter: cloudflare()`.
The platform serves the prerendered files as static files, and its function handles other requests
(pages that can't be prerendered, API routes, `actions` and on-demand server elements).

| Platform   | Output                                    | ISR                         |
| ---------- | ----------------------------------------- | --------------------------- |
| Vercel     | `.vercel/output` (Build Output API)       | Vercel's CDN cache          |
| Netlify    | `.netlify/v1/functions`                   | Netlify's durable CDN cache |
| Cloudflare | `dist/cloudflare/index.js` (Worker entry) | A bound KV namespace        |

## Vercel

The build command is `npm run build`, nothing else to configure. The function uses the Node.js runtime.

## Netlify

Set the static directory in `netlify.toml`:

```toml
[build]
  command = "npm run build"
  publish = "dist/web"
```

## Cloudflare

Deploy to Workers, with Workers Static Assets for static files. Add `wrangler.jsonc` to the project root:

```jsonc
{
  "name": "my-app",
  "main": "dist/cloudflare/index.js",
  "compatibility_date": "2026-03-01",
  // gem-ssr isolates the state of each request with `AsyncLocalStorage`
  "compatibility_flags": ["nodejs_compat"],
  // Gemkit paths have no trailing `/`
  "assets": { "directory": "dist/web", "html_handling": "drop-trailing-slash" },
  // Optional, the KV used by ISR
  "kv_namespaces": [{ "binding": "GEMKIT_CACHE", "id": "<namespace id>" }]
}
```

Then run `npm run build` and `npx wrangler deploy`. A Worker has no file system, so server code can't read
project files at runtime. Read them at build time (for example when prerendering), or bundle them into the
code.

The Worker `env` (KV, D1, AI, Vectorize and other bindings) and `ctx` are passed to `handle`, `load`,
`actions`, API routes and server elements as [`platform`](./007-request.md#platform).

Other Worker exports go in `src/worker.ts`, which is merged into the Worker entry at build time:
- Handlers in its default export (for example `scheduled`, `queue`) are merged into the Worker default
  export. `fetch` is handled by Gemkit.
- Other exports (for example Durable Object and Workflow classes) are exported as is; bind them in
  `wrangler.jsonc`.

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

`src/worker.ts` is bundled by Wrangler, not Rsbuild, so it can import `cloudflare:workers`, but it has no
Gem compilation or auto imports, and its modules are separate instances from the app server code.

## ISR

- On Vercel and Netlify, the CDN caches pages that set `revalidate`: responses carry a CDN cache header with
  `stale-while-revalidate`, so after expiry the CDN returns the old content and requests the function to
  rerender in the background. `revalidatePath` can't purge the CDN cache, the page updates once it expires.
- On Cloudflare with a `GEMKIT_CACHE` KV binding, pages and data files are cached like `gemkit start` does,
  and rerendered in `waitUntil`. Without the binding every request is rendered.

## Custom adapters

Other platforms can implement `GemkitAdapter`, which has two parts:
- `runtime`: the runtime module (a package name or an absolute path), bundled by the server build. It exports
  `createHandler(renderer, template)` and returns the handler the platform needs. `renderer` is created by the
  server build; pass it as is to `createFetchHandler` from `@mantou/gemkit/handler`, which handles pages, data, forms, server elements and
  API routes, with options for what differs between platforms: `readStatic` (read prerendered files, not
  needed when the platform serves static files first), `isrStore` (the ISR storage) or `cdnCache` (the
  response header when the CDN caches ISR pages). The handler takes the platform [`{ env, ctx }`](./007-request.md#platform) as its second argument.
  On a Node.js runtime, `createNodePlatform(ctx)` creates the platform with `process.env` as `env`; when the
  request URL from the platform can't be trusted (e.g. always `http:` behind a proxy), `withOrigin(request, origin)`
  replaces its origin.
- `write(ctx)`: writes the files the platform needs after the build. `ctx.handlerFile` is the function entry
  of the server build, which has a named export `createHandler(template)`; the platform entry calls it with
  `ctx.template`. `ctx.webDir` is the directory to serve as static files, `ctx.srcDir` is the source directory, and `ctx.cacheDir` has the files
  prerendered at build time for pages that set `revalidate`, which a platform can use as the initial ISR cache.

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

The server build is CommonJS without split chunks, so a platform can run it directly or bundle it again.
