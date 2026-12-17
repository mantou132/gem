import { getBinaryMetadata, type Options, transformSync } from '@swc/core';

// 插件的编译缓存，默认是项目中的 `.swc`
export const SWC_CACHE_ROOT = 'node_modules/.cache/swc';

const PLUGIN_PROBE_ID = '\0unplugin-gem-plugin-probe';

export interface SwcPluginProbeDeps {
  transformSync?: (src: string, options?: Options) => unknown;
  getBinaryMetadata?: () => { target?: string };
  platform?: NodeJS.Platform;
  arch?: string;
}

/**
 * Probe whether the installed `@swc/core` binary was compiled with the `plugin` feature.
 *
 * When `@swc/core` is built without the `plugin` feature (for example `@swc/core-win32-arm64-msvc`),
 * it silently ignores `jsc.experimental.plugins` instead of failing to resolve a nonexistent plugin.
 */
export function isSwcPluginSupported(transformSyncFn: (src: string, options?: Options) => unknown = transformSync) {
  try {
    transformSyncFn('', {
      filename: 'probe.ts',
      jsc: {
        parser: { syntax: 'typescript' },
        experimental: {
          cacheRoot: SWC_CACHE_ROOT,
          plugins: [[PLUGIN_PROBE_ID, {}]],
        },
      },
    });
    return false;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes(PLUGIN_PROBE_ID) || /plugin/i.test(message)) {
      return true;
    }
    throw error;
  }
}

export function formatUnsupportedSwcPluginError({
  getBinaryMetadata: getBinaryMetadataFn = getBinaryMetadata,
  platform = process.platform,
  arch = process.arch,
}: Pick<SwcPluginProbeDeps, 'getBinaryMetadata' | 'platform' | 'arch'> = {}) {
  let target: string | undefined;
  try {
    target = getBinaryMetadataFn?.()?.target;
  } catch {
    // Ignore metadata lookup errors and fall back to platform/arch.
  }

  const targetLabel = target || `${platform}-${arch}`;
  const isWinArm64 = (platform === 'win32' && arch === 'arm64') || /aarch64.*windows|win32.*arm64/i.test(targetLabel);
  const workaround = isWinArm64
    ? 'On Windows ARM64, use the x64 build of Node.js (runs via Windows emulation with @swc/core-win32-x64-msvc), or remove unplugin-gem and import Gem APIs explicitly.'
    : 'Use a Node.js architecture whose @swc/core binary includes the plugin feature, or remove unplugin-gem and import Gem APIs explicitly.';

  return `[unplugin-gem] The installed @swc/core binary (${targetLabel}) was built without Wasm plugin support, so swc-plugin-gem cannot run. ${workaround}`;
}

export function assertSwcPluginSupport(deps?: SwcPluginProbeDeps) {
  if (!isSwcPluginSupported(deps?.transformSync)) {
    throw new Error(formatUnsupportedSwcPluginError(deps));
  }
}

let cachedSupport: boolean | undefined;

export function ensureSwcPluginSupport() {
  if (cachedSupport === true) return;
  if (cachedSupport === false) {
    throw new Error(formatUnsupportedSwcPluginError());
  }
  if (!isSwcPluginSupported()) {
    cachedSupport = false;
    throw new Error(formatUnsupportedSwcPluginError());
  }
  cachedSupport = true;
}
