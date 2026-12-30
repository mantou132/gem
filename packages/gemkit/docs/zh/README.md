---
hero:
  title: Gemkit
  desc: 用 Rsbuild 构建 Gem 应用。页面可以在构建时预渲染，也可以在收到请求时由服务端渲染。
  actions:
    - text: 开始使用
      link: ./guide/README.md
    - text: API 参考
      link: ./reference/002-api.md
features:
  - title: 文件路由
    icon: /icons/routing.svg
    desc: '`src/pages` 中的文件决定路由，支持嵌套布局和带类型的参数。'
    link: ./guide/001-routing.md
  - title: SSR 和 SSG
    icon: /icons/rendering.svg
    desc: 首次访问直接返回 HTML，水合后由浏览器接管页面导航。
    link: ./guide/010-rendering.md
  - title: 服务端元素
    icon: /icons/server.svg
    desc: 让元素只在服务端运行，或等到用户交互时再加载代码。
    link: ./guide/008-server-elements.md
  - title: 表单 actions
    icon: /icons/request.svg
    desc: 在服务端校验表单数据，即使浏览器禁用了 JavaScript 也能显示错误。
    link: ./guide/005-actions.md
  - title: 国际化
    icon: /icons/globe.svg
    desc: 把语言包放到 `src/locales`，按需为页面地址添加语言前缀。
    link: ./guide/009-i18n.md
  - title: Rsbuild 插件
    icon: /icons/rsbuild.svg
    desc: 继续使用已有的 Rsbuild 插件，分别配置浏览器和服务端构建。
    link: ./reference/001-config.md
---

## 快速开始 {#从一个文件开始}

```sh
npm create gemkit@latest my-app
cd my-app
npm install
npm run dev
```

替换 `src/pages/index.ts` 的内容，打开终端显示的地址。

```ts
// src/pages/index.ts
@page('Home')
export default class extends GemElement {
  @template()
  #content = () => html`<h1>Hello Gemkit</h1>`;
}
```

这个文件对应首页 `/`。Gemkit 会自动导入装饰器和模板函数。
运行 `npm run build`，就能在 `dist/web/index.html` 看到预渲染的页面。

接下来可以[添加页面和共享布局](./guide/README.md#页面)，或[选择部署方式](./guide/011-deploy.md)。

## 性能对比

用四个框架实现同一个 RealWorld 应用，浏览器分别需要下载多少 JavaScript？

![客户端 JavaScript](https://raw.githubusercontent.com/mantou132/realworld/framework-comparison/frameworks/bench/results/charts/1-js.png)

[查看完整对比](./guide/015-benchmark.md)，了解 SSR 吞吐量、Lighthouse 评分、客户端导航和测试通过情况。

## 相关包

Gemkit 基于 [Gem](https://gemjs.org) 和 [gem-ssr](https://github.com/mantou132/gem/tree/main/packages/gem-ssr) 实现。
[GemBook](https://book.gemjs.org) 使用 Gemkit 构建了这个网站。
