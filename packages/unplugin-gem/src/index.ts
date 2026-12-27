import { createRequire } from 'node:module';
import path from 'node:path';

import { transform } from '@swc/core';
import type { UnpluginFactory } from 'unplugin';
import { createUnplugin } from 'unplugin';

import {
  createEntryProxyCode,
  createEsbuildHmrPlan,
  createRuntimeModuleCode,
  decodeVirtualEntry,
  getHmrFilters,
  getHmrTarget,
  getHmrTransformTarget,
  HMR_RUNTIME_ID_PATTERN,
  injectEsbuildHelper,
  isHmrRuntimeId,
  isNonDomWebpackTarget,
  loadRollupHmrId,
  prependGemHmrEntry,
  resolveHelperFromContext,
  resolveRollupHmrId,
  shouldInjectHmr,
  VIRTUAL_RUNTIME_ID,
  VIRTUAL_RUNTIME_PUBLIC,
  wrapRollupInput,
} from './hmr.js';
import { assertSwcPluginSupport, SWC_CACHE_ROOT } from './swc.js';
import type { UnpluginGemOptions } from './types.js';
import { cleanId, matchesFilter, toArray } from './utils.js';

export type { HmrOptions, HmrTarget, UnpluginGemOptions } from './types.js';

const TRANSFORM_EXTENSIONS = /\.(?:[cm]?[jt]s|[jt]sx)(?:[?#].*)?$/;
const require = createRequire(import.meta.url);
const swcPluginPath = require.resolve('swc-plugin-gem');

// Gem reads SSR functionality provided by `@mantou/gem-ssr`, and after replacing it with `undefined` during client-side build, the SSR code is minified and removed.
// Keep length unchanged, without affecting sourcemap
const SSR_HOOK = 'globalThis.__GEM_SSR__';
const SSR_HOOK_REPLACEMENT = 'undefined'.padEnd(SSR_HOOK.length);

// Rewrite element classes marked with `@server()` and `@lazy()` during client build, and rewrite element modules marked with `@client()` during server build.
// `?gem-lazy` is the actual code for lazy view elements. A key is added only when the build target is not determinable.
function getSsrTarget(ssr: boolean | undefined, isClient: boolean | undefined, id: string) {
  if (!ssr) return false;
  if (isClient === undefined) return true;
  if (!isClient) return 'server';
  return /[?&]gem-lazy\b/.test(id) ? 'lazy-chunk' : 'client';
}

/**
 * Generate the `autoImportDts` file without transforming modules, e.g. before type checking;
 * same as the plugin, an existing file is kept
 */
export async function generateAutoImportDts({ autoImport, autoImportDts }: UnpluginGemOptions) {
  assertSwcPluginSupport();
  // DTS is generated at plugin creation. Simply convert an empty module.
  await transform('', {
    filename: 'auto-import.ts',
    jsc: {
      parser: { syntax: 'typescript' },
      experimental: {
        cacheRoot: SWC_CACHE_ROOT,
        plugins: [[swcPluginPath, { autoImport: autoImport ?? false, autoImportDts: autoImportDts ?? false }]],
      },
    },
  });
}

export const unpluginFactory: UnpluginFactory<UnpluginGemOptions | undefined> = (options = {}, meta) => {
  const hmrTarget = getHmrTarget(options, meta.framework);
  const { helper, include: hmrInclude, exclude: hmrExclude } = getHmrFilters(options);
  const moduleInclude = toArray(options.include);
  const moduleExclude = toArray(options.exclude);
  let nonDomBuild = false;
  // Do not remove SSR code or rewrite elements when judgment is impossible, e.g. Rollup
  let clientBuild: boolean | undefined;
  let esbuildUsesEntryProxy = false;

  return {
    name: 'unplugin-gem',
    enforce: 'pre',

    buildStart() {
      assertSwcPluginSupport();
    },

    transform: {
      filter: { id: TRANSFORM_EXTENSIONS },
      async handler(code, id, transformOptions?: { ssr?: boolean }) {
        if (!TRANSFORM_EXTENSIONS.test(id)) return;
        const filename = cleanId(id);

        // Include Gems from `node_modules`
        const isClient = meta.framework === 'vite' ? !transformOptions?.ssr : clientBuild;
        const stripped = isClient && code.includes(SSR_HOOK) ? code.replaceAll(SSR_HOOK, SSR_HOOK_REPLACEMENT) : code;
        const skip = () => (stripped === code ? undefined : { code: stripped, map: null });

        if (moduleInclude.length && !moduleInclude.some((pattern) => matchesFilter(filename, pattern))) return skip();
        if (moduleExclude.some((pattern) => matchesFilter(filename, pattern))) return skip();
        if (isHmrRuntimeId(filename, helper) || decodeVirtualEntry(filename)) return skip();

        assertSwcPluginSupport();

        try {
          const moduleHmrTarget = getHmrTransformTarget(hmrTarget, filename, hmrExclude, {
            nonDom: nonDomBuild,
            ssr: transformOptions?.ssr,
          });
          const result = await transform(stripped, {
            filename,
            sourceMaps: true,
            jsc: {
              parser: {
                syntax: /\.(?:[cm]?ts|tsx)$/.test(filename) ? 'typescript' : 'ecmascript',
                tsx: filename.endsWith('.tsx'),
                jsx: filename.endsWith('.jsx'),
                decorators: true,
                // ES decorators allow `@dec export class`, consistent with TypeScript parsing.
                decoratorsBeforeExport: true,
              },
              transform: {
                decoratorVersion: '2023-11',
              },
              externalHelpers: true,
              target: 'es2024',
              experimental: {
                cacheRoot: SWC_CACHE_ROOT,
                runPluginFirst: true,
                plugins: [
                  [
                    swcPluginPath,
                    {
                      styleMinify: options.styleMinify ?? false,
                      htmlMinify: options.htmlMinify ?? false,
                      autoImport: options.autoImport ?? false,
                      autoImportDts: options.autoImportDts ?? false,
                      agentTool: options.agentTool ?? false,
                      resolvePath: options.resolvePath ?? false,
                      preload: options.preload ?? false,
                      hmr: moduleHmrTarget,
                      selectorCompatible: options.selectorCompatible ?? false,
                      ssr: getSsrTarget(options.ssr, isClient, id),
                    },
                  ],
                ],
              },
            },
          });

          return {
            // The esbuild adapter of `unplugin` uses `if (code)` to determine whether it takes over; for empty strings (e.g., server-side cleared `@client()` modules), it falls back to the original source.
            code: result.code || 'export {};',
            map: result.map,
          };
        } catch (error) {
          this.error(`Failed to transform ${id}: ${error}`);
        }
      },
    },

    resolveId: {
      filter: { id: HMR_RUNTIME_ID_PATTERN },
      handler(id) {
        if (!hmrTarget || !HMR_RUNTIME_ID_PATTERN.test(id)) return;
        return VIRTUAL_RUNTIME_ID;
      },
    },

    load: {
      filter: { id: HMR_RUNTIME_ID_PATTERN },
      handler(id) {
        if (!hmrTarget || cleanId(id) !== VIRTUAL_RUNTIME_ID) return;
        return createRuntimeModuleCode(helper);
      },
    },

    webpack(compiler) {
      nonDomBuild = isNonDomWebpackTarget(compiler.options.target);
      clientBuild = !nonDomBuild;
      if (hmrTarget) prependGemHmrEntry(compiler, options);
    },

    rspack(compiler) {
      nonDomBuild = isNonDomWebpackTarget(compiler.options.target);
      clientBuild = !nonDomBuild;
      if (hmrTarget) prependGemHmrEntry(compiler, options);
    },

    vite: {
      transformIndexHtml: {
        order: 'pre',
        handler(_html, ctx) {
          if (!hmrTarget) return;
          if (ctx.server === undefined) return;
          if (!shouldInjectHmr([ctx.filename, ctx.path, ctx.originalUrl], hmrInclude, hmrExclude)) return;
          return [
            {
              tag: 'script',
              attrs: { type: 'module', src: `/@id/${VIRTUAL_RUNTIME_PUBLIC}` },
              injectTo: 'head-prepend',
            },
          ];
        },
      },
    },

    rollup: {
      options(inputOptions) {
        if (!hmrTarget) return;
        inputOptions.input = wrapRollupInput(inputOptions.input, hmrInclude, hmrExclude);
      },
      resolveId(id) {
        if (!hmrTarget) return;
        return resolveRollupHmrId(this, id);
      },
      load(id) {
        if (!hmrTarget) return;
        return loadRollupHmrId(this, id, helper);
      },
    },

    rolldown: {
      options(inputOptions) {
        clientBuild = inputOptions.platform !== 'node';
        if (!hmrTarget) return;
        inputOptions.input = wrapRollupInput(inputOptions.input, hmrInclude, hmrExclude);
      },
      resolveId(id) {
        if (!hmrTarget) return;
        return resolveRollupHmrId(this, id);
      },
      load(id) {
        if (!hmrTarget) return;
        return loadRollupHmrId(this, id, helper);
      },
    },

    esbuild: {
      config(initialOptions) {
        nonDomBuild = initialOptions.platform === 'node';
        clientBuild = !nonDomBuild;
        if (!hmrTarget) return;
        esbuildUsesEntryProxy = false;
        if (nonDomBuild) return;

        const helperPath = resolveHelperFromContext(initialOptions.absWorkingDir, helper);
        if (!helperPath) return;

        if (initialOptions.entryPoints) {
          const plan = createEsbuildHmrPlan(initialOptions.entryPoints, hmrInclude, hmrExclude);
          if (plan.strategy === 'inject') {
            initialOptions.inject = injectEsbuildHelper(initialOptions.inject, helperPath, helper);
          } else if (plan.strategy === 'proxy') {
            initialOptions.entryPoints = plan.entryPoints;
            esbuildUsesEntryProxy = true;
          }
          return;
        }

        if (shouldInjectHmr([initialOptions.stdin?.sourcefile], hmrInclude, hmrExclude)) {
          initialOptions.inject = injectEsbuildHelper(initialOptions.inject, helperPath, helper);
        }
      },
      setup(build) {
        if (!hmrTarget || !esbuildUsesEntryProxy) return;

        build.onResolve({ filter: /unplugin-gem-hmr-entry:/ }, (args) => {
          const original = decodeVirtualEntry(args.path);
          if (!original) return;
          return {
            path: path.isAbsolute(original)
              ? original
              : path.resolve(args.resolveDir || build.initialOptions.absWorkingDir || process.cwd(), original),
            namespace: 'unplugin-gem-hmr',
          };
        });

        build.onLoad({ filter: /.*/, namespace: 'unplugin-gem-hmr' }, (args) => ({
          contents: createEntryProxyCode(args.path, helper),
          loader: 'js',
          resolveDir: path.dirname(args.path),
        }));
      },
    },
  };
};

export const unplugin = /* #__PURE__ */ createUnplugin(unpluginFactory);

export default unplugin;
