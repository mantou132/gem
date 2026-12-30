# Deployment overview {#deploy}

Run `npm run build` from the project root. Choose a deployment target based on which requests need server code.

- <span id="static-hosting">[Static hosting](./012-static-hosting.md)</span> works for prerendered sites, <span id="single-page-apps">[single-page apps](./012-static-hosting.md#single-page-apps)</span> and <span id="partially-client-only-apps">[apps with client-only routes](./012-static-hosting.md#partially-client-only-apps)</span>.
- <span id="node.js">[Node.js](./013-node.md)</span> handles request-time rendering, form actions and API routes. Run `gemkit start` or integrate a <span id="custom-server">[custom server](./013-node.md#custom-server)</span>.
- <span id="platforms">[Managed platforms](./014-platforms.md)</span> run dynamic requests in functions. Use the built-in adapters for <span id="vercel">[Vercel](./014-platforms.md#vercel)</span>, <span id="netlify">[Netlify](./014-platforms.md#netlify)</span> and <span id="cloudflare">[Cloudflare](./014-platforms.md#cloudflare)</span> or write a <span id="custom-adapters">[custom adapter](./014-platforms.md#custom-adapters)</span>.

## Build output

| Output        | Content                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------- |
| `dist/web`    | Client assets, prerendered pages, `__data.json`, `__elements.json`, `404.html`, and `.br`/`.gz` files for Node.js |
| `dist/server` | The server bundle and the HTML template used for dynamic rendering                                                |
| `dist/cache`  | Pages with `revalidate`, used by `gemkit start`, see [ISR](#incremental-static-regeneration)                      |

## Incremental static regeneration

Pages such as products or articles are numerous and change over time, so prerendering all of them at build
time doesn't fit. Export `revalidate` (seconds) from the server module:

```ts
// src/pages/products/[id].server.ts
import type { ServerContext } from './[id].$types';

export const revalidate = 60;

export const paths = async () => (await getHotProducts()).map(({ id }) => ({ id }));

export async function load({ params }: ServerContext) {
  return getProduct(params.id);
}
```

- `paths` only returns the popular pages, which are prerendered at build time. Other pages are prerendered
  and cached by `gemkit start` on the first request.
- When the cache is older than `revalidate` seconds, the old content is returned and the page is rerendered
  in the background, at most once at a time per page.
- The page, `__data.json` and `__elements.json` are cached together, so client navigation uses the cache
  too and doesn't need on-demand server elements.
- The conditions are the same as for prerendering: pages that read the request or cookies, requests with a
  query, and results other than 200, such as redirects and errors, are not cached and are rendered on the
  server.
- After a mutation, call `revalidatePath(pathname)` in an action or an API route to clear the cache, so the
  next request rerenders the page.
- The cache is in `dist/cache` and is cleared on every build. It isn't shared between server instances.
  Where the file system isn't writable, such as serverless, the platform's cache is used, see <span id="isr">[platform ISR](./014-platforms.md#isr)</span>.

Content that must be live, such as price or stock, belongs in an API route requested by the client, or in a
server element rendered on demand.

## Caching

Gemkit sets `Cache-Control: private, no-store` on responses that read the request or cookies, or set
cookies, so a CDN doesn't share personal content. Keep that header when configuring a proxy.

Dynamically rendered responses can set `Cache-Control` and other headers with
[`setHeaders`](./007-request.md#response-headers). Prerendered files are served by the static server or the
platform without them, so configure their headers on the platform.

Prerendered HTML and `__data.json` are public files, but a new deploy replaces them at the same path.
Pages already open during a deploy don't mix the two versions, see [Redeploying](./010-rendering.md#redeploying).
Use a short cache lifetime or purge the cache after deploying. Hashed assets in `dist/web/static` never
change, so they can be cached for a long time. `gemkit start` sets these headers.

## What changes between environments

- Development renders every request and has HMR.
- A production build prerenders pages and enables `process.env.GEMKIT_PRERENDER`.
- `prerender = false` pages, ISR, API routes, `actions` and on-demand server elements need `gemkit start`,
  the function of a [platform](./014-platforms.md), or another server that runs the Gemkit handler.
- Behavior with a query string differs between a [static host](./012-static-hosting.md) and `gemkit start`.
