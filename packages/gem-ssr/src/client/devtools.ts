import { hydrated } from './hydration';
import { lazyElements, loading } from './lazy';
import { GemServerElement } from './server-element';

/** SSR information read by Gem devtools */
export interface SSRDevToolsHook {
  hydrated: typeof hydrated;
  GemServerElement: typeof GemServerElement;
  lazyElements: typeof lazyElements;
  loading: typeof loading;
}

declare global {
  interface GemDevToolsHook {
    ssr?: SSRDevToolsHook;
  }
}

// Set only when devtools is installed. At this point, the gem might not have been written to the exported API.
const hook = globalThis.__GEM_DEVTOOLS__HOOK__ as GemDevToolsHook | undefined;

if (hook) hook.ssr = { hydrated, GemServerElement, lazyElements, loading };
