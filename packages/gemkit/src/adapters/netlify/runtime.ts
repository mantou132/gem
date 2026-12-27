import { CDN_STALE_SECONDS } from '../../constants';
import { createFetchHandler, createNodePlatform, type Renderer } from '../../handler';
import type { PlatformContext } from '../../types';

/** Netlify Functions: static files take precedence, ISR leverages Netlify's persistent CDN caching, `platform.ctx` is Netlify's `Context` */
export function createHandler(renderer: Renderer, template: string) {
  const handler = createFetchHandler(renderer, template, {
    cdnCache: (revalidate) => [
      'netlify-cdn-cache-control',
      `public, durable, s-maxage=${revalidate}, stale-while-revalidate=${CDN_STALE_SECONDS}`,
    ],
  });
  return (request: Request, context: PlatformContext) => handler(request, createNodePlatform(context));
}
