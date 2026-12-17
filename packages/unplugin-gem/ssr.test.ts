import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { rspack } from '@rspack/core';
import { build as esbuild } from 'esbuild';
import { rolldown } from 'rolldown';
import { rollup } from 'rollup';
import webpack from 'webpack';

import { unplugin } from './dist/index.js';
import rspackPlugin from './dist/rspack.js';
import webpackPlugin from './dist/webpack.js';

const SERVER_ELEMENT_SOURCE = `
import { customElement, GemElement, html, template } from '@mantou/gem';
import { server } from '@mantou/gemkit';

const render = () => 'server-only-content';

@customElement('app-server-el')
@server()
export class AppServerElement extends GemElement {
  @template()
  #content = () => html\`\${render()}\`;
}
`;

const CLIENT_ELEMENT_SOURCE = `
import { customElement, GemElement, html, template } from '@mantou/gem';
import { client } from '@mantou/gemkit';

@customElement('app-client-el')
@client()
export class AppClientElement extends GemElement {
  @template()
  #content = () => html\`client-only-content\`;
}
`;

const LAZY_ELEMENT_SOURCE = `
import { customElement, GemElement, html, template } from '@mantou/gem';
import { lazy } from '@mantou/gemkit';

@customElement('app-lazy-el')
@lazy()
export class AppLazyElement extends GemElement {
  @template()
  #content = () => html\`lazy-content\`;
}
`;

const STORE_AND_HOOK_SOURCE = `
import { createStore } from '@mantou/gem';

export const hasSsrHook = Boolean(globalThis.__GEM_SSR__);
export const store = createStore({ count: 0 });
`;

const getTransformHandler = (options: Parameters<typeof unplugin.raw>[0], framework: 'vite' | 'rollup') => {
  const plugin = unplugin.raw(options, { framework });
  const handler = typeof plugin.transform === 'object' ? plugin.transform.handler : plugin.transform;
  assert.ok(handler);
  return handler;
};

const buildContext = {
  error(error: unknown): never {
    throw error;
  },
};

const runCompiler = (compiler: {
  run(cb: (error?: Error | null, stats?: { hasErrors(): boolean; toString(opts?: unknown): string }) => void): void;
  close(cb: (error?: Error | null) => void): void;
}) =>
  new Promise<void>((resolve, reject) => {
    compiler.run((error, stats) => {
      const finish = (buildError?: Error | null) => {
        compiler.close((closeError) => {
          if (buildError || closeError) reject(buildError || closeError);
          else resolve();
        });
      };

      if (error) finish(error);
      else if (stats?.hasErrors()) finish(new Error(stats.toString({ all: false, errors: true })));
      else finish();
    });
  });

test('client builds replace globalThis.__GEM_SSR__ with equal-length undefined even in excluded modules', async () => {
  const transform = getTransformHandler({ ssr: true, exclude: /node_modules/ }, 'vite');
  const source = 'export const ssr = globalThis.__GEM_SSR__;\n';

  const clientExcluded = await transform.call(buildContext, source, '/node_modules/@mantou/gem/dist/index.js', {});
  assert.ok(typeof clientExcluded === 'object' && clientExcluded);
  assert.equal(clientExcluded.code.length, source.length);
  assert.doesNotMatch(clientExcluded.code, /__GEM_SSR__/);
  assert.match(clientExcluded.code, /undefined/);

  const serverExcluded = await transform.call(buildContext, source, '/node_modules/@mantou/gem/dist/index.js', {
    ssr: true,
  });
  assert.equal(serverExcluded, undefined);
});

test('Vite transform routes client, server, and lazy-chunk SSR targets', async () => {
  const transform = getTransformHandler({ ssr: true }, 'vite');

  const serverOnClient = await transform.call(buildContext, SERVER_ELEMENT_SOURCE, '/src/server-el.ts', {});
  const serverOnServer = await transform.call(buildContext, SERVER_ELEMENT_SOURCE, '/src/server-el.ts', { ssr: true });
  assert.doesNotMatch(
    typeof serverOnClient === 'object' && serverOnClient ? serverOnClient.code : '',
    /server-only-content/,
  );
  assert.match(typeof serverOnServer === 'object' && serverOnServer ? serverOnServer.code : '', /server-only-content/);

  const clientOnClient = await transform.call(buildContext, CLIENT_ELEMENT_SOURCE, '/src/client-el.ts', {});
  const clientOnServer = await transform.call(buildContext, CLIENT_ELEMENT_SOURCE, '/src/client-el.ts', { ssr: true });
  assert.match(typeof clientOnClient === 'object' && clientOnClient ? clientOnClient.code : '', /client-only-content/);
  assert.doesNotMatch(
    typeof clientOnServer === 'object' && clientOnServer ? clientOnServer.code : '',
    /client-only-content/,
  );

  const lazyStub = await transform.call(buildContext, LAZY_ELEMENT_SOURCE, '/src/lazy-el.ts', {});
  const lazyChunk = await transform.call(buildContext, LAZY_ELEMENT_SOURCE, '/src/lazy-el.ts?gem-lazy', {});
  const lazyOnServer = await transform.call(buildContext, LAZY_ELEMENT_SOURCE, '/src/lazy-el.ts', { ssr: true });
  assert.match(typeof lazyStub === 'object' && lazyStub ? lazyStub.code : '', /\?gem-lazy/);
  assert.doesNotMatch(typeof lazyStub === 'object' && lazyStub ? lazyStub.code : '', /lazy-content/);
  assert.match(typeof lazyChunk === 'object' && lazyChunk ? lazyChunk.code : '', /lazy-content/);
  assert.match(typeof lazyOnServer === 'object' && lazyOnServer ? lazyOnServer.code : '', /lazy-content/);
});

test('esbuild detects client vs node SSR builds from platform', async (context) => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'unplugin-gem-ssr-esbuild-'));
  context.after(() => rm(fixture, { recursive: true }));
  await Promise.all([
    writeFile(path.join(fixture, 'server-el.ts'), SERVER_ELEMENT_SOURCE),
    writeFile(path.join(fixture, 'client-el.ts'), CLIENT_ELEMENT_SOURCE),
    writeFile(path.join(fixture, 'hook.ts'), STORE_AND_HOOK_SOURCE),
  ]);

  const common = {
    absWorkingDir: fixture,
    entryPoints: { serverEl: './server-el.ts', clientEl: './client-el.ts', hook: './hook.ts' },
    bundle: true,
    external: ['@mantou/gem', '@mantou/gem/*', '@mantou/gemkit', '@swc/helpers/*'],
    format: 'esm' as const,
    write: false,
  };

  const browserBuild = await esbuild({
    ...common,
    outdir: 'browser',
    platform: 'browser',
    plugins: [unplugin.esbuild({ ssr: true })],
  });
  const browserFiles = Object.fromEntries(
    browserBuild.outputFiles.map((file) => [path.basename(file.path), file.text]),
  );
  assert.doesNotMatch(browserFiles['serverEl.js'] ?? '', /server-only-content/);
  assert.match(browserFiles['clientEl.js'] ?? '', /client-only-content/);
  assert.doesNotMatch(browserFiles['hook.js'] ?? '', /__GEM_SSR__/);

  const nodeBuild = await esbuild({
    ...common,
    outdir: 'node',
    platform: 'node',
    plugins: [unplugin.esbuild({ ssr: true })],
  });
  const nodeFiles = Object.fromEntries(nodeBuild.outputFiles.map((file) => [path.basename(file.path), file.text]));
  assert.match(nodeFiles['serverEl.js'] ?? '', /server-only-content/);
  assert.doesNotMatch(nodeFiles['clientEl.js'] ?? '', /client-only-content/);
  assert.match(nodeFiles['hook.js'] ?? '', /__GEM_SSR__/);
});

test('Rolldown detects client vs node SSR builds while Rollup only adds keys', async (context) => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'unplugin-gem-ssr-rollup-'));
  context.after(() => rm(fixture, { recursive: true }));
  const entry = path.join(fixture, 'entry.ts');
  await writeFile(entry, `${STORE_AND_HOOK_SOURCE}\n${SERVER_ELEMENT_SOURCE}`);

  const external = (id: string) => id.startsWith('@mantou/') || id.startsWith('@swc/');

  const rolldownBrowser = await rolldown({
    input: entry,
    external,
    platform: 'browser',
    plugins: [unplugin.rolldown({ ssr: true })],
  });
  const rolldownBrowserCode = (await rolldownBrowser.generate({ format: 'es' })).output[0]?.code ?? '';
  assert.doesNotMatch(rolldownBrowserCode, /__GEM_SSR__/);
  assert.doesNotMatch(rolldownBrowserCode, /server-only-content/);

  const rolldownNode = await rolldown({
    input: entry,
    external,
    platform: 'node',
    plugins: [unplugin.rolldown({ ssr: true })],
  });
  const rolldownNodeCode = (await rolldownNode.generate({ format: 'es' })).output[0]?.code ?? '';
  assert.match(rolldownNodeCode, /__GEM_SSR__/);
  assert.match(rolldownNodeCode, /server-only-content/);

  const rollupBundle = await rollup({
    input: entry,
    external,
    plugins: [unplugin.rollup({ ssr: true })],
  });
  const rollupCode = (await rollupBundle.generate({ format: 'es' })).output[0]?.code ?? '';
  assert.match(rollupCode, /__GEM_SSR__/);
  assert.match(rollupCode, /server-only-content/);
  assert.match(rollupCode, /createStore\(\{\s*count:\s*0\s*\},\s*["']/);
});

for (const [name, createCompiler, plugin] of [
  ['Webpack', webpack, webpackPlugin],
  ['Rspack', rspack, rspackPlugin],
] as const) {
  test(`${name} detects client vs node SSR builds from target`, async (context) => {
    const fixture = await mkdtemp(path.join(tmpdir(), `unplugin-gem-ssr-${name.toLowerCase()}-`));
    context.after(() => rm(fixture, { recursive: true }));
    await writeFile(path.join(fixture, 'entry.ts'), 'export const hasSsrHook = Boolean(globalThis.__GEM_SSR__);');

    const webOutput = path.join(fixture, 'web');
    await runCompiler(
      createCompiler({
        context: fixture,
        entry: './entry.ts',
        mode: 'development',
        target: 'web',
        output: { filename: 'main.js', path: webOutput },
        plugins: [plugin({ ssr: true })],
      }),
    );

    const nodeOutput = path.join(fixture, 'node');
    await runCompiler(
      createCompiler({
        context: fixture,
        entry: './entry.ts',
        mode: 'development',
        target: 'node',
        output: { filename: 'main.js', path: nodeOutput },
        plugins: [plugin({ ssr: true })],
      }),
    );

    const [webCode, nodeCode] = await Promise.all([
      readFile(path.join(webOutput, 'main.js'), 'utf8'),
      readFile(path.join(nodeOutput, 'main.js'), 'utf8'),
    ]);
    assert.doesNotMatch(webCode, /__GEM_SSR__/);
    assert.match(nodeCode, /__GEM_SSR__/);
  });
}
