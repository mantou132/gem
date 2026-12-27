import { createFetchHandler, type Handler, type IsrStore, type Renderer } from '../../handler';
import type { PlatformContext, PlatformEnv } from '../../types';

/** Part used in Cloudflare KV */
interface KVNamespace {
  getWithMetadata<M>(key: string): Promise<{ value: string | null; metadata: M | null }>;
  put(key: string, value: string, options?: { metadata?: unknown }): Promise<void>;
  delete(key: string): Promise<void>;
}

/** ISR's KV storage stores write time in metadata. */
function createKvStore(kv: KVNamespace): IsrStore {
  return {
    async get(file) {
      const { value, metadata } = await kv.getWithMetadata<{ time: number }>(file);
      return value === null || !metadata ? undefined : { content: value, time: metadata.time };
    },
    set: (files) => {
      const metadata = { time: Date.now() };
      return Promise.all([...files].map(([file, content]) => kv.put(file, content, { metadata })));
    },
    delete: (files) => Promise.all(files.map((file) => kv.delete(file))),
  };
}

export interface CloudflareEnv {
  /** Pages with `revalidate` set use ISR; otherwise, each request renders fresh. */
  GEMKIT_CACHE?: KVNamespace;
}

/**
 * Cloudflare Workers serve static files via Workers Static Assets.
 * The Worker's Cache API is not available on `workers.dev`, so ISR uses KV;
 * `platform` is the Worker's `env` (binding) and `ctx` (`ExecutionContext`).
 */
export function createHandler(renderer: Renderer, template: string) {
  // KV can only retrieve from `env` within a request.
  let handler: Handler | undefined;
  return {
    fetch(request: Request, env: CloudflareEnv & PlatformEnv, ctx: PlatformContext) {
      const kv = env.GEMKIT_CACHE;
      handler ||= createFetchHandler(renderer, template, { isrStore: kv && createKvStore(kv) });
      return handler(request, { env, ctx });
    },
  };
}
