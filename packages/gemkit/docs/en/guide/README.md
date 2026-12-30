# Introduction

Gemkit is an application framework for [Gem](https://gemjs.org) built on [Rsbuild](https://rsbuild.rs).
It maps files in `src/pages` to routes. By default, Gemkit renders each page on the server and hydrates it in the browser.
Pages that don't depend on the request are prerendered at build time (SSG), so the same app can be deployed
to a static host or to a Node.js server.

It is implemented as an Rsbuild plugin, so the Rsbuild configuration, dev server, build pipeline and plugins
are all still available.

## Create an app

Choose an empty directory or a new one and run these commands.

```sh
npm create gemkit@latest my-app
cd my-app
npm install
npm run dev
```

Open the URL printed by the dev server. Edit `src/pages/index.ts` and save it to see the page update.
You can also use [`gemkit init`](../reference/003-cli.md#gemkit-init) to create a project or include Tailwind CSS.

## A page

Replace the contents of `src/pages/about.ts` in the starter, then visit `/about`.

```ts
// src/pages/about.ts
@page('About')
export default class extends GemElement {
  @template()
  #content = () => html`<h1>About</h1>`;
}
```

The default export must be a Gem element. Its tag name is generated from the file path, so you don't need to
call `@customElement`. The file path also determines the URL.

Gem and common Gemkit APIs are auto-imported, so the examples in this documentation omit their imports.
See [`gem`](../reference/001-config.md#gem).

## A layout

```ts
// src/pages/_layout.ts
@layout()
export default class extends GemElement {
  @template()
  #content = () =>
    html`
      <header>My Site</header>
      <main><gemkit-outlet></gemkit-outlet></main>
    `;
}
```

`<gemkit-outlet>` renders the next matched layout or page. When navigating between pages under the same layout,
the layout is kept and its state is not recreated.

## Add to an existing Rsbuild project

Install Gem and Gemkit together so the app and the server renderer share a single Gem runtime.

```sh
npm install @mantou/gem @mantou/gemkit
```

```ts
// rsbuild.config.ts
import { pluginGemkit } from '@mantou/gemkit/plugin';
import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  plugins: [pluginGemkit({ title: 'My Site', titleTemplate: '%s | My Site' })],
});
```

The plugin generates the route table, the client entry and the server entry in `.gemkit`, and builds two
environments: `web` and `node`. You can still add any other Rsbuild plugins and configuration.

Gem and Gemkit are published as TypeScript source. The project's `tsconfig.json` needs to extend
`.gemkit/tsconfig.json` (see [Configuration](../reference/001-config.md)), and:
- Use TypeScript 5.9 or later, since the source uses newer DOM types such as `cookieStore`.
- Set `moduleResolution` to `bundler`.

## What next

- Explore the <span id="project-structure">[project structure](./000-project-structure.md)</span> to find app entry points and generated files.
- Add dynamic parameters with [file-based routing](./001-routing.md).
- Load [server data](./004-server-data.md) for each request.
- Use the <span id="commands">[CLI](../reference/003-cli.md)</span> to build your app and choose a [deployment target](./011-deploy.md).
