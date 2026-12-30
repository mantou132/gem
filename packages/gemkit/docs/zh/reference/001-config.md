# 配置

Gemkit 是一个 Rsbuild 插件，在 `rsbuild.config.ts` 中添加：

```ts
import { defineConfig } from '@rsbuild/core';
import { pluginGemkit } from '@mantou/gemkit/plugin';

export default defineConfig({
  plugins: [
    pluginGemkit({
      title: '我的网站',
      titleTemplate: '%s | 我的网站',
    }),
  ],
});
```

## 插件选项

### `title`

- 类型：`string`
- 默认值：`''`

网站标题，页面没有 `title` 选项时使用。

### `titleTemplate`

- 类型：`string`
- 默认值：`'%s'`

标题模板，第一个 `%s` 会替换成页面标题。模板中没有 `%s` 时页面标题会被忽略。

### `srcDir`

- 类型：`string`
- 默认值：`'src'`

包含 `pages`、`locales`、`elements`、`app.ts`、`app.server.ts`、`app.client.ts` 和 `index.html` 的目录。
相对于项目根目录，可以指向提供页面的其他包。`.gemkit` 和 `dist` 仍然生成在项目根目录。

### `defaultLanguage`

- 类型：`string`
- 默认值：存在 `en.json` 时是 `'en'`，否则是文件名排序后的第一个语言

默认语言默认没有 URL 前缀，除非开启 `prefixDefaultLanguage`。默认语言必须有语言文件。

### `localeFile`

- 类型：`string`
- 默认值：`undefined`

默认从 `src/locales/<lang>.json` 读取语言包。每种语言使用一个目录时，
设置 `localeFile: 'basic.json'` 让 Gemkit 读取 `src/locales/<lang>/basic.json`。
只有包含该文件的目录才会被识别为语言。见[国际化](../guide/009-i18n.md#配置)。

### `prefixDefaultLanguage`

- 类型：`boolean`
- 默认值：`false`

默认语言也使用路径前缀，例如 `/en/about`。除 `localePrefix = false` 的页面外，没有前缀的路径跳转到用户上次使用的语言、浏览器偏好的语言或者默认语言，
静态托管时也一样，见[国际化](../guide/009-i18n.md#没有前缀的路径)。

### `site`

- 类型：`string`
- 默认值：`undefined`

设置网站的公开地址，例如 `site: 'https://example.com'`。Gemkit 为状态码为 200 的页面生成
`<link rel="canonical">`。同一路径有多个语言版本时，还会为可用的语言生成带 `hreflang` 的
`alternate` 链接。多种语言共享同一 URL 的页面只生成 `canonical` 链接。

### `sitemap`

- 类型：`boolean`
- 默认值：`true`

设置 [`site`](#site) 后，构建会把可索引的预渲染页面写入 `dist/web/sitemap.xml`。
只收录状态码为 200 且未标记 `noindex` 的页面。没有符合条件的页面时不生成文件。
已有 `sitemap.xml` 文件或[自定义站点地图路由](./012-utilities.md#sitemap)时，Gemkit 会保留它。
设置 `sitemap: false` 可单独关闭自动生成。

### `prerender`

- 类型：`boolean`
- 默认值：`true`

在构建时预渲染静态路由和 `paths` 返回的动态路由。为 `false` 时所有页面按请求渲染，需要服务器。

单个页面或者布局可以在服务端模块中导出 `export const prerender = false` 来关闭，
在布局中设置会对它下面的所有页面生效。

### `nativeStreaming`

- 类型：`boolean`
- 默认值：`false`

在请求时渲染的页面中，为标记了 [`@stream()`](../guide/008-server-elements.md) 的异步元素启用原生 HTML 乱序输出。
未标记的元素仍按文档顺序输出。开启后不检测浏览器能力。预渲染文件和 ISR 生成的静态 HTML 仍包含完整内容。

### `adapter`

- 类型：`GemkitAdapter | false`
- 默认值：根据构建环境识别

部署平台，构建时输出平台需要的文件，见[部署平台](../guide/014-platforms.md)。
内置的 `vercel()`、`netlify()`、`cloudflare()` 从 `@mantou/gemkit/plugin` 导入：

```ts
import { cloudflare, pluginGemkit } from '@mantou/gemkit/plugin';

pluginGemkit({ adapter: cloudflare() });
```

没有设置时，在 Vercel、Netlify 上构建时根据它们设置的环境变量识别，Cloudflare Workers Builds 中或者项目根目录的
Wrangler 配置的 `main` 是 `dist/cloudflare/index.js` 时使用 `cloudflare()`。都没有或者为 `false` 时使用 Node.js（`gemkit start` 或者静态托管）。
开发时总是使用 Node.js。

### `gem`

- 类型：`UnpluginGemOptions`
- 默认值：`undefined`

传递给 [unplugin-gem](https://github.com/mantou132/gem/tree/main/packages/unplugin-gem) 的选项。
Gemkit 设置包含路径，启用样式和 HTML 压缩、选择器兼容、preload、`agentTool` 和 SSR，开发时启用 HMR。
这里的选项可以覆盖默认值。

默认自动导入 Gem API、常用的 [Gemkit API](./002-api.md)、`i18n`、`apis` 和 `<srcDir>/elements` 下的元素。
各主题的参考页说明了哪些成员需要手动导入。当前项目的完整列表见 `.gemkit/auto-import.d.ts`。

`autoImport` 和 Gemkit 的默认值合并，键是包名或者别名，不是文件路径。
`src` 是 `<srcDir>` 的别名（打包工具和 `.gemkit/tsconfig.json` 中都有），默认 `<app-foo>` 会导入
`src/elements/foo`，设置 `elements.src` 会替换这个默认值：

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

## 扩展 Rsbuild 配置

`rsbuild.config.ts` 中的其他配置照常生效。Gemkit 构建两个环境：`web`（浏览器）和 `node`（服务端渲染和预渲染），
顶层配置对两个环境都生效，只用于一个环境的配置写在 `environments.web` 或者 `environments.node` 中，
Rsbuild 会把它和顶层配置合并。

只在浏览器运行的依赖（例如 WebGL、Emscripten 编译的 wasm 模块）放在 `ssr = false` 的页面或者
[`@client()`](../guide/008-server-elements.md) 元素中，服务端构建时这些模块被替换成空模块，依赖不会进入 `node` 环境。
其他打包问题和普通的 Rsbuild 项目一样处理，例如：

```ts
// rsbuild.config.ts
export default defineConfig({
  plugins: [pluginGemkit()],
  tools: {
    rspack: {
      module: {
        rules: [
          // 着色器等 Rsbuild 不认识的文件，`import code from "./a.glsl?raw"` 导入内容
          { resourceQuery: /^\?raw$/, type: 'asset/source' },
          // `.wasm` 默认作为模块，通过 `?url` 导入文件地址
          { test: /\.wasm$/, resourceQuery: /^\?url$/, type: 'asset/resource' },
          {
            // Emscripten 产物中 Node.js 的分支，wasm 通过 `locateFile` 和 `?url` 加载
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

## 生成的文件

Gemkit 在 `.gemkit` 中生成：

| 文件               | 说明                                                                              |
| ------------------ | --------------------------------------------------------------------------------- |
| `client.ts`        | 客户端入口，根据页面和预渲染状态生成。                                            |
| `server.ts`        | 服务端入口，SSR 构建和预渲染使用。                                                |
| `handler.ts`       | 部署平台的函数入口，使用 `adapter` 时生成。                                       |
| `routes.ts`        | 路由表。                                                                          |
| `links.ts`         | `$gemkit/links`，见[页面链接](../guide/001-routing.md#页面链接)。                 |
| `i18n.ts`          | `$gemkit/i18n`，见[国际化](../guide/009-i18n.md)。                                |
| `api.ts`           | `$gemkit/api`，见 [API 路由](../guide/006-api-routes.md)。                        |
| `env.d.ts`         | 资源模块和 `@rsbuild/core/types` 的类型声明。                                     |
| `auto-import.d.ts` | `@mantou/gemkit`、`$gemkit/*` 和 `gem.autoImport` 的自动导入类型。                |
| `tsconfig.json`    | 路径别名和类型，在项目的 `tsconfig.json` 中继承它。                               |
| `types/`           | 每个路由的 `<名称>.$types.d.ts`，见[参数类型](../guide/001-routing.md#参数类型)。 |

`.gemkit` 会被 Git 忽略。继承它的 tsconfig 才能获得 `$gemkit/*` 和自动导入的类型：

```json
{
  "extends": "./.gemkit/tsconfig.json"
}
```

它包含项目根目录中的所有文件（`include` 为 `../**/*`），项目可以用自己的 `include` 覆盖。
`paths` 相对于 `.gemkit` 目录，项目设置 `baseUrl` 后会以 `baseUrl` 为准而失效，这时需要在项目中重新设置 `paths`。

`rsbuild dev` 和 `rsbuild build` 启动时生成，只做类型检查时运行 `gemkit sync`，不需要构建。
模板的 `prepare` 脚本在安装依赖后运行它，`check` 脚本先运行它再执行 `tsc`。

每次构建都会覆盖这些文件。应用可导入[公开模块](./011-generated.md) `$gemkit/links`、`$gemkit/i18n`、
`$gemkit/api` 和路由类型 `./<名称>.$types`。其余文件供 Gemkit 内部使用。

## 构建产物

| 目录          | 内容                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------ |
| `dist/web`    | 客户端资源、预渲染的页面、`__data.json`、`__elements.json`、`404.html`，Node.js 部署时还有压缩的 `.br`、`.gz` 文件 |
| `dist/server` | SSR 产物和 HTML 模板。                                                                                             |
| `dist/cache`  | ISR 页面缓存，构建时清空。                                                                                         |

客户端构建之后，HTML 模板会从 `dist/web` 中移走，避免静态托管把它当作首页。
见[部署](../guide/011-deploy.md)。

## 环境变量

`PORT`、`HOST`、`ORIGIN` 和 `GEMKIT_PRERENDER` 见[命令行的环境变量](./003-cli.md#环境变量)。
