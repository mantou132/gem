import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { type GemkitAdapter, importPath, writeFile } from '../../plugin/adapter';

/**
 * Cloudflare Workers: outputs Worker entry `dist/cloudflare/index.js`, bundled by Wrangler
 * In `wrangler.jsonc`, `main` refers to this file, and `assets.directory` is set to `dist/web`.
 * ISR uses the bound `GEMKIT_CACHE` KV
 *
 * Merge exports from `src/worker.ts` into Worker entrypoint: merge handling functions (e.g. `scheduled`, `queue`) specified in the default export.
 * `fetch` is handled by Gemkit. All other exports (e.g., Durable Object, Workflow classes) are exported as-is.
 * Wrangler bundles this file directly, so it can import `cloudflare:workers`.
 */
export function cloudflare(): GemkitAdapter {
  return {
    name: 'cloudflare',
    // Parse into path. Allows import even when gemkit is not directly installed, e.g. gem-book
    runtime: createRequire(import.meta.url).resolve('@mantou/gemkit/adapters/cloudflare'),
    write({ srcDir, distDir, handlerFile, template }) {
      const outDir = path.join(distDir, 'cloudflare');
      const workerFile = fs.readdirSync(srcDir).find((file) => /^worker\.[cm]?[jt]s$/.test(file));
      const worker = workerFile && importPath(outDir, path.join(srcDir, workerFile));
      const handler = `createHandler(${JSON.stringify(template)})`;
      writeFile(
        path.join(outDir, 'index.js'),
        `import { createHandler } from ${importPath(outDir, handlerFile)};\n` +
          (worker
            ? `import * as worker from ${worker};\n\n` +
              `export * from ${worker};\n\n` +
              `export default { ...worker.default, fetch: ${handler}.fetch };\n`
            : `\nexport default ${handler};\n`),
      );
    },
  };
}
