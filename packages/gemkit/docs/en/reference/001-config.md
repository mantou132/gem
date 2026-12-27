# Configuration

Gemkit is an Rsbuild plugin. Add it to `rsbuild.config.ts`:

```ts
import { defineConfig } from '@rsbuild/core';
import { pluginGemkit } from '@mantou/gemkit/plugin';

export default defineConfig({
  plugins: [
    pluginGemkit({
      title: 'My Site',
      titleTemplate: '%s | My Site',
    }),
  ],
});
```

## Plugin options

### `title`

- Type: `string`
- Default: `''`

The site title. It is used for pages without a `title` option.

### `titleTemplate`

- Type: `string`
- Default: `'%s'`

The title template. The first `%s` is replaced with the page title. A page title is ignored when the
template has no `%s`.

### `srcDir`

- Type: `string`
- Default: `'src'`

The directory that contains `pages`, `locales`, `elements`, `app.ts`, `app.server.ts`, `app.client.ts` and `index.html`.
It is resolved from the project root and can point to another package that provides the pages.
`.gemkit` and `dist` are still generated in the project root.

### `defaultLanguage`

- Type: `string`
- Default: `'en'` when `en.json` exists, otherwise the first language file by name

The default language. It has no URL prefix unless `prefixDefaultLanguage` is enabled. It must have a
language file.

### `prefixDefaultLanguage`

- Type: `boolean`
- Default: `false`

Put the default language under a prefix too, for example `/en/about`. Except on routes with `localePrefix = false`, unprefixed paths redirect to the
language the user used last, the browser's preferred language or the default language, including on a
static host. See [Internationalization](../guide/009-i18n.md#unprefixed-paths).

### `prerender`

- Type: `boolean`
- Default: `true`

Prerender static routes and the dynamic routes returned by `paths` at build time. When `false`, every
page is rendered on demand and needs a server.

Individual pages and layouts can opt out in their server module with `export const prerender = false`,
or in a layout to disable it for all of its pages.

### `adapter`

- Type: `GemkitAdapter | false`
- Default: detected from the build environment

The deployment platform, the build writes the files it needs, see
[Platforms](../guide/011-deploy.md#platforms). The built-in `vercel()`, `netlify()` and `cloudflare()` are
imported from `@mantou/gemkit/plugin`:

```ts
import { cloudflare, pluginGemkit } from '@mantou/gemkit/plugin';

pluginGemkit({ adapter: cloudflare() });
```

When unset, builds on Vercel and Netlify are detected from the environment variables they set, and
`cloudflare()` is used in Cloudflare Workers Builds or when the `main` of the Wrangler config in the project root is
`dist/cloudflare/index.js`. Otherwise,
or when `false`, Node.js is used (`gemkit start` or static hosting). Development always uses Node.js.

### `gem`

- Type: `UnpluginGemOptions`
- Default: `undefined`

Options passed to [unplugin-gem](https://github.com/mantou132/gem/tree/main/packages/unplugin-gem).
Gemkit sets the include paths, auto-import of Gem APIs, common `@mantou/gemkit` APIs (except `HttpError`,
`formatTitle` and types), `i18n`, `apis` and `<srcDir>/elements` elements, style and HTML minification,
selector compatibility, preload, `agentTool` and SSR, and enables HMR in development. Options here override those
defaults; `hmr` can still be overridden separately.

`autoImport` is merged with the Gemkit defaults instead. Keys are package names or aliases, not file paths.
`src` is an alias of `<srcDir>` (in both the bundler and `.gemkit/tsconfig.json`), and by default
`<app-foo>` imports `src/elements/foo`. Setting `elements.src` replaces that default:

```ts
pluginGemkit({
  gem: {
    autoImport: {
      members: { 'src/utils': ['format'] },
      elements: {
        src: { 'app-*': '/components/*' },
        'my-ui': { 'my-*': '/elements/*' },
      },
    },
  },
});
```

## Extending the Rsbuild config

The rest of `rsbuild.config.ts` works as usual. Gemkit builds two environments: `web` (browser) and `node`
(server rendering and prerendering). Top-level options apply to both. Put options for only one of them in
`environments.web` or `environments.node`, which Rsbuild merges with the top-level config.

Put browser-only dependencies (e.g. WebGL, Emscripten-compiled wasm modules) in `ssr = false` pages or
[`@client()`](../guide/008-server-elements.md) elements. Those modules are replaced with empty modules in the
server build, so the dependencies never reach the `node` environment. Handle other bundling issues as in any
Rsbuild project, for example:

```ts
// rsbuild.config.ts
export default defineConfig({
  plugins: [pluginGemkit()],
  tools: {
    rspack: {
      module: {
        rules: [
          // Files Rsbuild doesn't know, such as shaders: `import code from "./a.glsl?raw"`
          { resourceQuery: /^\?raw$/, type: 'asset/source' },
          // `.wasm` is a module by default; import its URL with `?url`
          { test: /\.wasm$/, resourceQuery: /^\?url$/, type: 'asset/resource' },
          {
            // Node.js branches in Emscripten output; load the wasm through `locateFile` and `?url`
            test: /[\\/]my-emulator[\\/]/,
            parser: { url: false },
            resolve: { alias: { module: false } },
          },
        ],
      },
    },
  },
});
```

## Generated files

Gemkit generates into `.gemkit`:

| File               | Description                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `client.ts`        | The client entry, generated from the pages and prerender state.                              |
| `server.ts`        | The server entry, used by the SSR build and prerendering.                                    |
| `handler.ts`       | The function entry for the platform, when an `adapter` is used.                              |
| `routes.ts`        | The route table.                                                                             |
| `i18n.ts`          | `$gemkit/i18n`, see [i18n](../guide/009-i18n.md).                                            |
| `api.ts`           | `$gemkit/api`, see [API routes](../guide/006-api-routes.md).                                 |
| `env.d.ts`         | Type declarations for resource modules and `@rsbuild/core/types`.                            |
| `auto-import.d.ts` | Auto-import types for `@mantou/gemkit`, `$gemkit/*` and `gem.autoImport`.                    |
| `tsconfig.json`    | Path aliases and types, extend it from the project `tsconfig.json`.                          |
| `types/`           | `<name>.$types.d.ts` of every route, see [Param types](../guide/001-routing.md#param-types). |

`.gemkit` is ignored by Git. Extend its tsconfig to get types for `$gemkit/*` and auto-imports:

```json
{
  "extends": "./.gemkit/tsconfig.json"
}
```

It includes every file in the project root (`include` is `../**/*`); the project can override it with its own
`include`. Its `paths` are relative to the `.gemkit` directory. If the project sets `baseUrl`, they are resolved
from `baseUrl` instead and break, so redefine `paths` in the project.

They are generated when `rsbuild dev` and `rsbuild build` start. To only type check, run `gemkit sync`, no build
is needed. The starter's `prepare` script runs it after installing dependencies, and its `check` script runs it
before `tsc`.

The generated files are overwritten at every build. Don't import them directly, except `$gemkit/i18n`,
`$gemkit/api` and the routes' `./<name>.$types`.

## Build output

| Directory     | Content                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------- |
| `dist/web`    | Client assets, prerendered pages, `__data.json`, `__elements.json`, `404.html`, and `.br`/`.gz` files for Node.js |
| `dist/server` | SSR bundle and the HTML template.                                                                                 |
| `dist/cache`  | ISR page cache, cleared at each build.                                                                            |

The HTML template is moved out of `dist/web` after the client build, so a static host doesn't serve it as
the home page. See [Deploy](../guide/011-deploy.md).

## Environment

| Variable           | Description                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| `PORT`             | The port of `gemkit start`, default `3000`.                                                         |
| `HOST`             | The address `gemkit start` listens on, all addresses by default.                                    |
| `ORIGIN`           | The public origin of `gemkit start`, for `url`, `Secure` cookies and same-origin checks.            |
| `GEMKIT_PRERENDER` | Set by the build. `'false'` means pages are not prerendered and the client skips `__elements.json`. |
