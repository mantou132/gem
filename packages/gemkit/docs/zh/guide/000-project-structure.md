# 项目结构

Gemkit 默认在 `src/pages` 中查找页面。可以通过 [`srcDir`](../reference/001-config.md#srcdir) 修改源码目录。

```
src/
  pages/
    _layout.ts         根布局，渲染 `<gemkit-outlet>` 显示子路由
    _error.ts          错误页面，也是没有匹配的路径的 404 页面
    index.ts           /
    about.ts           /about
    blog/
      _layout.ts       嵌套布局，在 /blog/* 页面之间导航时保留
      index.ts         /blog
      [slug].ts        /blog/:slug
      [slug].server.ts /blog/:slug 的服务端数据和表单处理
      [...rest].ts     /blog/*
  locales/
    en.json            默认语言，没有路径前缀
    zh.json            /zh/*
```

只有 `pages` 目录是必需的，`locales` 只在需要[国际化](./009-i18n.md)时使用。布局是可选的，没有 `_layout.ts` 时页面直接渲染在根 outlet 中。

## 应用文件

除了 `pages` 和 `locales`，这些可选文件用来配置应用：

| 文件                | 用途                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `src/app.ts`        | 在路由之前导入，用来设置全局样式、store 等。                                                    |
| `src/app.server.ts` | 服务端请求的 `handle` 和 `handleError`。                                                        |
| `src/app.client.ts` | 只在客户端执行，在 `src/app.ts` 之后导入，例如注册 service worker；客户端错误的 `handleError`。 |
| `src/worker.ts`     | Cloudflare Worker 的其他导出，见[部署](./014-platforms.md#cloudflare)。                         |
| `src/index.html`    | 自定义 HTML 模板。                                                                              |
| `src/elements/*.ts` | 根据 `app-*` 标签自动导入的元素（见下文）。                                                     |

Gemkit 自动更新或补充 `<head>` 中的 `<title>`，默认将页面插入 `</body>` 前。要指定插入位置，在模板中添加 `<!--gemkit-body-->`。

`src/elements` 中的元素可以直接在模板中使用，不需要导入。`src/elements/counter.ts` 就是
`app-counter` 元素，可以使用 [`gem.autoImport`](../reference/001-config.md#gem) 插件选项修改或者添加其他元素。
这个功能由 [unplugin-gem](https://github.com/mantou132/gem/tree/main/packages/unplugin-gem) 实现。

## 生成的文件

开发服务器启动时，Gemkit 会把路由表、入口文件和类型声明写入 `.gemkit/`。
修改路由后，可以运行 [`gemkit sync`](../reference/003-cli.md#gemkit-sync) 单独更新类型。
构建时，客户端资源和预渲染的页面写入 `dist/web/`，服务端产物写入 `dist/server/`。
见[配置](../reference/001-config.md#生成的文件)和[部署](./011-deploy.md)。
