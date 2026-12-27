import { getRequestListener } from '@hono/node-server';

import { CDN_STALE_SECONDS } from '../../constants';
import { createFetchHandler, createNodePlatform, type Renderer, withOrigin } from '../../handler';

// Vercel runtime sets context for each request, and `@vercel/functions`' `waitUntil` also retrieves it from here.
const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');

const platform = createNodePlatform({
  waitUntil: (promise) => (globalThis as any)[REQUEST_CONTEXT]?.get?.()?.waitUntil(promise),
});

/** Vercel Node.js Functions: static files take priority, ISR leverages Vercel's CDN caching, `platform.ctx` offers only `waitUntil` */
export function createHandler(renderer: Renderer, template: string) {
  const handler = createFetchHandler(renderer, template, {
    cdnCache: (revalidate) => [
      'vercel-cdn-cache-control',
      `s-maxage=${revalidate}, stale-while-revalidate=${CDN_STALE_SECONDS}`,
    ],
  });
  // The request protocol received by the function is always `http:`; use Vercel's `x-forwarded-proto` to determine the actual protocol.
  return getRequestListener((request) => {
    const proto = request.headers.get('x-forwarded-proto');
    const input = proto ? withOrigin(request, `${proto}://${new URL(request.url).host}`) : request;
    return handler(input, platform);
  });
}
