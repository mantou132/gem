import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { type GemkitAdapter, writeFile } from '../../plugin/adapter';

/**
 * Vercel: Outputs the `.vercel/output` for the Build Output API, function runs on Node.js runtime
 * ISR uses Vercel's CDN caching
 */
export function vercel(): GemkitAdapter {
  return {
    name: 'vercel',
    // Parse into path. Allows import even when gemkit is not directly installed, e.g. gem-book
    runtime: createRequire(import.meta.url).resolve('@mantou/gemkit/adapters/vercel'),
    write({ rootPath, webDir, serverDir, template }) {
      const outputDir = path.join(rootPath, '.vercel/output');
      const funcDir = path.join(outputDir, 'functions/__gemkit.func');
      fs.rmSync(outputDir, { recursive: true, force: true });
      fs.cpSync(webDir, path.join(outputDir, 'static'), { recursive: true });
      // Function entry is a file and does not require prerendering of other outputs.
      fs.mkdirSync(funcDir, { recursive: true });
      for (const file of ['handler.js', 'package.json'])
        fs.copyFileSync(path.join(serverDir, file), path.join(funcDir, file));
      writeFile(
        path.join(funcDir, 'entry.js'),
        `module.exports = require('./handler.js').createHandler(${JSON.stringify(template)});\n`,
      );
      writeFile(
        path.join(funcDir, '.vc-config.json'),
        JSON.stringify({
          runtime: 'nodejs22.x',
          handler: 'entry.js',
          launcherType: 'Nodejs',
          supportsResponseStreaming: true,
        }),
      );
      writeFile(
        path.join(outputDir, 'config.json'),
        JSON.stringify({ version: 3, routes: [{ handle: 'filesystem' }, { src: '/.*', dest: '/__gemkit' }] }),
      );
    },
  };
}
