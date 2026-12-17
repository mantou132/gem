import assert from 'node:assert/strict';
import test from 'node:test';

import { assertSwcPluginSupport } from './dist/swc.js';

test('assertSwcPluginSupport passes when @swc/core supports Wasm plugins', () => {
  assert.doesNotThrow(() => assertSwcPluginSupport());
});

test('assertSwcPluginSupport throws a clear Windows ARM64 error when plugins are silently ignored', () => {
  assert.throws(
    () =>
      assertSwcPluginSupport({
        transformSync: () => ({ code: '' }),
        getBinaryMetadata: () => ({ target: 'aarch64-pc-windows-msvc' }),
      }),
    /aarch64-pc-windows-msvc.*without Wasm plugin support.*x64 build of Node\.js/,
  );
});

test('assertSwcPluginSupport rethrows unrelated @swc/core errors', () => {
  assert.throws(
    () =>
      assertSwcPluginSupport({
        transformSync: () => {
          throw new Error('Failed to load native binding');
        },
      }),
    /Failed to load native binding/,
  );
});
