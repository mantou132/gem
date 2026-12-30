---
hero:
  title: Gemkit
  desc: Build a Gem app with Rsbuild. Prerender pages at build time or render them on each request.
  actions:
    - text: Get started
      link: ./guide/README.md
    - text: API reference
      link: ./reference/002-api.md
features:
  - title: File-based routing
    icon: /icons/routing.svg
    desc: Turn files in `src/pages` into routes with typed parameters and nested layouts.
    link: ./guide/001-routing.md
  - title: SSR and SSG
    icon: /icons/rendering.svg
    desc: Serve HTML on the first visit and navigate in the browser after hydration.
    link: ./guide/010-rendering.md
  - title: Server elements
    icon: /icons/server.svg
    desc: Keep code on the server or load it when someone interacts with an element.
    link: ./guide/008-server-elements.md
  - title: Forms and actions
    icon: /icons/request.svg
    desc: Validate form data on the server and show errors even with JavaScript disabled.
    link: ./guide/005-actions.md
  - title: Internationalization
    icon: /icons/globe.svg
    desc: Add language packs in `src/locales` and choose which URLs get a language prefix.
    link: ./guide/009-i18n.md
  - title: Rsbuild plugin
    icon: /icons/rsbuild.svg
    desc: Use your existing Rsbuild plugins and configure the browser and server builds.
    link: ./reference/001-config.md
---

## Quick start {#start-with-a-file}

```sh
npm create gemkit@latest my-app
cd my-app
npm install
npm run dev
```

Replace the contents of `src/pages/index.ts` and open the URL printed by the dev server.

```ts
// src/pages/index.ts
@page('Home')
export default class extends GemElement {
  @template()
  #content = () => html`<h1>Hello Gemkit</h1>`;
}
```

This file serves `/`. Gemkit imports the decorators and template helpers automatically.
Run `npm run build` to prerender the page to `dist/web/index.html`.

[Add a page and a shared layout](./guide/README.md#a-page) or [choose a deployment target](./guide/011-deploy.md).

## Benchmark

How much JavaScript does the browser download for the same RealWorld app built with four different frameworks?

![Client JavaScript](https://raw.githubusercontent.com/mantou132/realworld/framework-comparison/frameworks/bench/results/charts/1-js.png)

[See the full benchmark](./guide/015-benchmark.md) for SSR throughput, Lighthouse scores, navigation and test coverage.

## Packages

Gemkit builds on [Gem](https://gemjs.org) and [gem-ssr](https://github.com/mantou132/gem/tree/main/packages/gem-ssr).
[GemBook](https://book.gemjs.org) uses Gemkit to build this site.
