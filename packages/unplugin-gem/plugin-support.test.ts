import assert from 'node:assert/strict';
import test from 'node:test';

import { assertSwcPluginSupport, formatUnsupportedSwcPluginError, isSwcPluginSupported } from './dist/swc.js';

test('isSwcPluginSupported returns true for the installed @swc/core with plugin support', () => {
  assert.equal(isSwcPluginSupported(), true);
  assert.doesNotThrow(() => assertSwcPluginSupport());
});

test('isSwcPluginSupported returns false when @swc/core silently ignores plugins', () => {
  const silentTransform = () => ({ code: '' });
  assert.equal(isSwcPluginSupported(silentTransform), false);
});

test('isSwcPluginSupported rethrows unrelated @swc/core errors', () => {
  const brokenTransform = () => {
    throw new Error('Failed to load native binding');
  };
  assert.throws(() => isSwcPluginSupported(brokenTransform), /Failed to load native binding/);
});

test('assertSwcPluginSupport throws a clear Windows ARM64 error when plugins are ignored', () => {
  const silentTransform = () => ({ code: '' });
  assert.throws(
    () =>
      assertSwcPluginSupport({
        transformSync: silentTransform,
        getBinaryMetadata: () => ({ target: 'aarch64-pc-windows-msvc' }),
        platform: 'win32',
        arch: 'arm64',
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /aarch64-pc-windows-msvc/);
      assert.match(error.message, /without Wasm plugin support/);
      assert.match(error.message, /x64 build of Node\.js/);
      return true;
    },
  );
});

test('formatUnsupportedSwcPluginError falls back cleanly for other unsupported targets', () => {
  const message = formatUnsupportedSwcPluginError({
    getBinaryMetadata: () => {
      throw new Error('unavailable');
    },
    platform: 'linux',
    arch: 'riscv64',
  });
  assert.match(message, /linux-riscv64/);
  assert.match(message, /without Wasm plugin support/);
  assert.doesNotMatch(message, /Windows ARM64/);
});
