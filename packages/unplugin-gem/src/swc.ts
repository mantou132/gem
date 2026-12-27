import { getBinaryMetadata, type Options, transformSync } from '@swc/core';

// Plugin compilation cache, default is `.swc` in the project.
export const SWC_CACHE_ROOT = 'node_modules/.cache/swc';

const PLUGIN_PROBE_ID = '\0unplugin-gem-plugin-probe';

interface SwcProbeDeps {
  transformSync?: (src: string, options?: Options) => unknown;
  getBinaryMetadata?: () => { target?: string };
}

let pluginSupported: boolean | undefined;

/**
 * Detects whether the Wasm `plugin` feature is included in the current `@swc/core`.
 * When not included (e.g. `@swc/core-win32-arm64-msvc`), SWC silently ignores `jsc.experimental.plugins` without throwing an error.
 */
export function assertSwcPluginSupport(deps?: SwcProbeDeps) {
  let supported = deps ? undefined : pluginSupported;
  if (supported === undefined) {
    try {
      (deps?.transformSync ?? transformSync)('', {
        filename: 'probe.ts',
        jsc: {
          parser: { syntax: 'typescript' },
          experimental: {
            cacheRoot: SWC_CACHE_ROOT,
            plugins: [[PLUGIN_PROBE_ID, {}]],
          },
        },
      });
      supported = false;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes(PLUGIN_PROBE_ID) && !/plugin/i.test(message)) throw error;
      supported = true;
    }
    if (!deps) pluginSupported = supported;
  }

  if (supported) return;

  const target = (deps?.getBinaryMetadata ?? getBinaryMetadata)()?.target || `${process.platform}-${process.arch}`;
  const hint = /aarch64.*windows|win32.*arm64/i.test(target)
    ? 'On Windows ARM64, use the x64 build of Node.js (with @swc/core-win32-x64-msvc), or remove unplugin-gem and import Gem APIs explicitly.'
    : 'Use a Node.js architecture whose @swc/core binary includes the plugin feature, or remove unplugin-gem and import Gem APIs explicitly.';

  throw new Error(
    `[unplugin-gem] The installed @swc/core binary (${target}) was built without Wasm plugin support, so swc-plugin-gem cannot run. ${hint}`,
  );
}
