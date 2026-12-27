import { html, render } from './lit-html';
import { createState, css, GemElement, setEngine } from './reactive';
import { version } from './version';

// Side effects declared in the `sideEffects` field of package.json;
// Declare `index.js` simultaneously. Otherwise, esbuild will skip this module when resolving the export from the entry point to reactive.
setEngine(html, render);

export * from './decorators';
export { directive } from './directive';
export { keyed } from './keyed';
export { createRef, mathml, svg, TemplateResult } from './lit-html';
export * from './reactive';
export { repeat } from './repeat';

// Only provides members for devtools usage. Importing the entire module would result in unused exports not being tree-shaken.
const hookExports = { GemElement, setEngine, html, render, css, createState, version };

type HookExports = typeof hookExports;

declare global {
  /** DevTools injected hook extensible for other packages, e.g., gem-ssr */
  interface GemDevToolsHook extends HookExports {}
  var __GEM_DEVTOOLS__HOOK__: GemDevToolsHook | Record<string, never> | undefined;
}

// Only record the first definition, usually the outermost App.
if (globalThis.__GEM_DEVTOOLS__HOOK__ && !globalThis.__GEM_DEVTOOLS__HOOK__.GemElement) {
  Object.assign(globalThis.__GEM_DEVTOOLS__HOOK__, hookExports);
}
