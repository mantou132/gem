# 简介

Gemkit 是 [Gem](https://gemjs.org) 的应用框架，构建在 [Rsbuild](https://rsbuild.rs) 之上。
它把 `src/pages` 中的文件映射为路由。默认情况下，Gemkit 在服务端渲染页面，然后在浏览器中水合。
不依赖请求的页面在构建时预渲染（SSG），所以同一个应用既可以部署到静态托管，也可以部署到 Node.js 服务器。

Gemkit 是一个 Rsbuild 插件，Rsbuild 的配置、开发服务器、构建流程和插件都可以继续使用。

## 创建应用

选择一个空目录或尚未创建的目录，运行以下命令。

```sh
npm create gemkit@latest my-app
cd my-app
npm install
npm run dev
```

打开终端显示的地址，修改 `src/pages/index.ts`，保存后就能看到变化。
也可以使用 [`gemkit init`](../reference/003-cli.md#gemkit-init) 创建项目或添加 Tailwind CSS。

## 页面

替换模板中 `src/pages/about.ts` 的内容，然后访问 `/about`。

```ts
// src/pages/about.ts
@page('About')
export default class extends GemElement {
  @template()
  #content = () => html`<h1>About</h1>`;
}
```

默认导出必须是一个 Gem 元素。标签名由文件路径生成，所以不需要调用 `@customElement`，
文件路径同时决定了 URL。

Gem 和常用的 Gemkit API 会自动导入，所以本文档的示例省略了它们的导入。见 [`gem`](../reference/001-config.md#gem)。

## 布局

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

`<gemkit-outlet>` 渲染下一个匹配的布局或者页面。在同一个布局下的页面之间导航时，
布局会被保留，状态不会重新创建。

## 添加到已有的 Rsbuild 项目

一起安装 Gem 和 Gemkit，让应用和服务端渲染器共用同一份 Gem 运行时。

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

插件会在 `.gemkit` 中生成路由表、客户端入口和服务端入口，并构建 `web` 和 `node` 两个环境。
你仍然可以添加其他 Rsbuild 插件和配置。

Gem 和 Gemkit 发布的是 TypeScript 源码，项目的 `tsconfig.json` 需要继承 `.gemkit/tsconfig.json`
（见[配置](../reference/001-config.md)），并且：
- 使用 TypeScript 5.9 或以上，源码中用到了更新的 DOM 类型，例如 `cookieStore`。
- `moduleResolution` 为 `bundler`。

## 接下来

- 查看<span id="项目结构">[项目结构](./000-project-structure.md)</span>，了解应用入口和生成的文件。
- 学习[文件路由](./001-routing.md)，给页面添加动态参数。
- 阅读[服务端数据](./004-server-data.md)，为每个请求加载数据。
- 用<span id="命令">[命令行工具](../reference/003-cli.md)</span>构建应用，再选择[部署方式](./011-deploy.md)。
