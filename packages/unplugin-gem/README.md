# unplugin-gem

Universal plugin for [Gem](https://github.com/mantou132/gem) element transformations.

Supports **Vite**, **Webpack**, **Rollup**, **esbuild**, **Rspack** and **Rolldown** through a single unified API.

## Features

- 🔄 **Auto Import** - Automatically import Gem APIs
- 🎨 **CSS Minification** - Minify CSS in `css`` template literals
- 📄 **HTML Minification** - Minify HTML in `html`/`svg`/`mathml`` template literals
- 🔍 **Selector Compatible** - Transform `&:hover` for Shadow DOM compatibility
- 📦 **Resource Preload** - Preload resources with `?preload` query
- 🤖 **Agent Tools** - Fill `@agentTool()` metadata from JSDoc and parameter types (opt-in)
- 🔥 **HMR Support** - Injects `@mantou/gem/helper/hmr` automatically (experimental)
- 🛠️ **Universal** - Works with all major bundlers

## Installation

```bash
npm install unplugin-gem
# or
pnpm add unplugin-gem
# or
yarn add unplugin-gem
```

## Usage

### Vite

```ts
// vite.config.ts
import gemPlugin from 'unplugin-gem/vite';

export default {
  plugins: [
    gemPlugin({
      autoImport: true,
      selectorCompatible: true,
      styleMinify: true,
      htmlMinify: true,
      hmr: true,
    }),
  ],
};
```

### Webpack

```js
// webpack.config.js
const gemPlugin = require('unplugin-gem/webpack');

module.exports = {
  plugins: [
    gemPlugin({
      autoImport: true,
      selectorCompatible: true,
      hmr: true,
    }),
  ],
};
```

### Rollup

```js
// rollup.config.js
import gemPlugin from 'unplugin-gem/rollup';

export default {
  plugins: [
    gemPlugin({
      autoImport: true,
      selectorCompatible: true,
      hmr: true,
    }),
  ],
};
```

### Rspack

```js
// rspack.config.js
import gemPlugin from 'unplugin-gem/rspack';

export default {
  plugins: [
    gemPlugin({
      autoImport: true,
      selectorCompatible: true,
      hmr: true,
    }),
  ],
};
```

### Rolldown

```js
// rolldown.config.js
import gemPlugin from 'unplugin-gem/rolldown';

export default {
  plugins: [
    gemPlugin({
      autoImport: true,
      selectorCompatible: true,
      hmr: true,
    }),
  ],
};
```

### esbuild

```js
// esbuild.config.js
import { build } from 'esbuild';
import gemPlugin from 'unplugin-gem/esbuild';

build({
  plugins: [
    gemPlugin({
      autoImport: true,
      selectorCompatible: true,
      hmr: true,
    }),
  ],
});
```

## HMR

Enable `hmr` to run [swc-plugin-gem](https://github.com/mantou132/gem/tree/main/crates/swc-plugin-gem)'s HMR transform and inject `@mantou/gem/helper/hmr`. You do not add the runtime yourself.

```ts
gemPlugin({
  hmr: true,
});
```

The runtime is injected for every supported bundler:
- **Webpack / Rspack**: prepended to each entry
- **Vite**: injected as a module script during `serve`
- **Rollup / Rolldown**: each selected input is wrapped so the helper runs first
- **esbuild**: added through `inject` (or an entry proxy when `hmr.include` is set)

Keep `hmr` off in production builds. The transform emits `import.meta.webpackHot` on webpack/Rspack and `import.meta.hot` elsewhere. Service worker / background / content script / Node entries are skipped by default because the runtime uses `window`.

Complete JavaScript HMR still needs a host that implements those APIs (webpack/Rspack/Vite, or Rolldown's experimental HMR). Rollup and esbuild only get the runtime so the transformed classes stay compatible.

## SSR

Enable `ssr` in both the client and server builds when using [`@mantou/gem-ssr`](https://github.com/mantou132/gem/tree/main/packages/gem-ssr):
- adds a key to module level `createStore`, so the store values updated on the server are restored on the client
- adds a key to module level `createTheme`/`createScopedTheme`/`createDecoratorTheme`, so the CSS variable names are the same on the server and the client
- in the client build, replaces `@server()` element classes with stubs and splits `@lazy()`
  elements into chunks loaded on demand
- in the server build, replaces `@client()` element modules with empty modules

In client builds, `globalThis.__GEM_SSR__` is replaced with `undefined` in all modules (including
`node_modules`), so the SSR code of Gem is removed by the minifier. Client builds are detected by
the Vite `ssr` flag, the Webpack/Rspack `target`, and the esbuild/Rolldown `platform`; Rollup builds are left unchanged,
only the keys are added, the elements are not rewritten.

## How It Works

This plugin wraps [swc-plugin-gem](https://github.com/mantou132/gem/tree/main/crates/swc-plugin-gem) and uses [unplugin](https://github.com/unjs/unplugin) to provide universal bundler support.

### Platform Support (Windows ARM64)

`unplugin-gem` requires an `@swc/core` binary compiled with the Wasm `plugin` feature. Upstream `@swc/core-win32-arm64-msvc` currently ships without that feature, so `unplugin-gem` detects this at build start and throws an error instead of silently skipping transforms. On Windows ARM64, use the x64 build of Node.js (runs via Windows emulation with `@swc/core-win32-x64-msvc`), or remove `unplugin-gem` and import Gem APIs explicitly.

## License

MIT
