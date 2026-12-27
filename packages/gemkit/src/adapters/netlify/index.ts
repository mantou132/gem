import { createRequire } from 'node:module';
import path from 'node:path';

import { type GemkitAdapter, importPath, writeFile } from '../../plugin/adapter';

/**
 * Netlify: Output functions from `.netlify/v1/functions`, with `publish = "dist/web"` in `netlify.toml`.
 * ISR uses Netlify's persistent CDN caching
 */
export function netlify(): GemkitAdapter {
  return {
    name: 'netlify',
    // Parse into path. Allows import even when gemkit is not directly installed, e.g. gem-book
    runtime: createRequire(import.meta.url).resolve('@mantou/gemkit/adapters/netlify'),
    write({ rootPath, handlerFile, template }) {
      const functionsDir = path.join(rootPath, '.netlify/v1/functions');
      writeFile(
        path.join(functionsDir, 'gemkit.mjs'),
        `import { createHandler } from ${importPath(functionsDir, handlerFile)};\n\n` +
          `export default createHandler(${JSON.stringify(template)});\n\n` +
          `export const config = { path: '/*', preferStatic: true };\n`,
      );
    },
  };
}
