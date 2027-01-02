# 服务端元素

Gemkit 可以把页面拆成服务端渲染、按需加载和只在浏览器运行的几种部分。
装饰器来自 [gem-ssr](https://github.com/mantou132/gem/tree/main/packages/gem-ssr)，
由 `@mantou/gemkit` 重新导出。

## `@server()`

用 `@server()` 标记的类只在服务端渲染，它的代码和依赖不会打包到客户端，
所以可以使用 Node.js API 和只能在服务端使用的包。输出的 HTML 保留在页面中，客户端不加载代码，也不水合。

```ts
@customElement('app-stars')
@server()
class AppStarsElement extends GemElement {
  @template()
  #content = () => html`<span>${countStars()}</span>`;
}
```

渲染之后没有客户端行为。适合在浏览器中不会改变，并且发送给每个用户成本较高的内容。客户端构建时这个模块会被替换成只保留 `@customElement` 的空壳，所以其中不能有其他导出或者元素。

## `@ssr()`

用 `@ssr()` 标记的方法或者字段在服务端渲染时执行并等待完成，执行后的元素状态随元素一起输出，
水合时直接使用，并跳过第一次执行。值必须可以序列化成 JSON。

在客户端，可以搭配 `@mounted()` 等生命周期装饰器，让元素在客户端导航创建时也执行该成员。恢复了 SSR 状态的元素在首轮副作用中跳过执行。

```ts
@customElement('app-news')
class AppNewsElement extends GemElement {
  #state = createState({ news: [] as { title: string }[] });

  @ssr()
  @mounted()
  #load = async () => this.#state({ news: await fetchNews() });

  @template()
  #content = () => html`${this.#state.news.map((item) => html`<p>${item.title}</p>`)}`;
}
```

## `@lazy()`

用 `@lazy()` 标记的元素在服务端渲染，客户端加载代码并水合之前一直显示服务端的 HTML。
代码会打包到单独的客户端 chunk 中，所以只能使用同构的代码。

```ts
@customElement('app-like-button')
@lazy({ on: 'visible' })
class AppLikeButtonElement extends GemElement {}
```

| `on`            | 加载代码的时机               |
| --------------- | ---------------------------- |
| `'interaction'` | 第一次用户交互时，默认值。   |
| `'load'`        | 页面加载完成、浏览器空闲时。 |
| `'visible'`     | 元素进入视口时。             |

`on` 是 `'interaction'` 时，触发加载的事件会在原来的目标上重新派发
（`pointerdown`、`click`、`focusin`、`keydown` 或 `input`），第一次点击不会丢失。

适合点赞按钮、评论框等很少使用的部分，用来减小首屏的客户端包。客户端构建时这个模块会被替换成按需加载入口，所以其中不能有其他导出或者元素。

## `@stream()` (实验性)

在 `rsbuild.config.ts` 中开启原生 HTML 乱序输出，默认关闭。

```ts
pluginGemkit({ nativeStreaming: true });
```

此配置只影响请求时渲染的页面。要试用静态路由，可以在对应的 `*.server.ts` 中导出
`export const prerender = false`。页面仍会等待 `load` 确定跳转、状态码和文档头。

从 `@mantou/gemkit` 导入 [`stream`](../reference/010-decorators.md#stream)。

在含有 `@ssr()` 异步成员的元素类上添加 `@stream()`。类上的 `@server()` 或 `@lazy()` 是可选的。
`@stream()` 不会注册或等待任意异步任务；没有 SSR 追踪的任务时，元素正常渲染，不产生补丁。
服务端先发送首次渲染的模板，再通过同一响应中的 `<template for>` 替换整个元素。占位内容应同步渲染、不可交互，并用 CSS 预留最终尺寸。
`@lazy()` 的加载条件对替换后的元素生效。同名元素还有占位时，触发加载会等到 `DOMContentLoaded`，避免提前水合占位。

普通元素须在文档解析完成后注册，例如使用不带 `async` 的 `<script type="module">`。
提前注册可能导致占位元素也被挂载，重复执行副作用。元素自身可以使用 `@shadow()`。
位于其他 Shadow Root 内的元素和带有 light DOM 子内容的元素仍按顺序输出。建议在补丁解析完成后水合父组件，
以免事件、引用或属性绑定留在被替换的元素上。静态预渲染和客户端导航继续使用完整 HTML。

## `@client()`

用 `@client()` 标记的元素只在客户端渲染。服务端只输出标签（包括 attribute 和子内容），
客户端正常渲染，不水合。模块中可以使用只在浏览器运行的代码，包括顶层代码：

```ts
@customElement('app-editor')
@client()
class AppEditorElement extends GemElement {}
```

服务端构建时这个模块会被替换成空模块，所以其中不能有其他导出或者元素。

## 客户端导航时如何获取 HTML

首屏的服务端元素 HTML 已经在文档中。客户端导航创建页面时，Gemkit 按下面的顺序获取：
1. 前进后退时，使用当前历史记录的缓存
2. `<页面路径>/__elements.json`，预渲染时生成
3. 同一轮渲染中的元素合并成一个 `POST /__gemkit_element` 请求

按需渲染的请求在静态托管上不可用。如果包含服务端元素的页面没有预渲染，
客户端导航到它时需要服务器。

即使页面中没有服务端元素，也会请求 `__elements.json`，因为客户端要渲染后才知道有没有。
关闭预渲染时，客户端跳过这个请求，直接按需渲染。

## 预取

`<gem-link>` 悬停或者获得焦点时，Gemkit 预取目标页面的模块、布局、服务端数据（`__data.json`）
和服务端元素 HTML（`__elements.json`）。结果在 30 秒内使用一次。
前进后退时直接恢复历史记录的状态，不发送请求。

完整的流程见[渲染](./010-rendering.md)。

## 安全

服务端元素请求中的 URL、attribute 和 property 由客户端指定，任何元素都可以用任意 URL 请求。
`handle` 中的路径检查不能保护服务端元素，需要在元素内部检查权限：

```ts
@customElement('app-admin-stats')
@server()
class AppAdminStatsElement extends GemElement {
  @template()
  #content = () => (getRequestEvent().locals.user?.admin ? html`...` : html``);
}
```

## Store

渲染服务端元素时更新的模块级 store 会发送给客户端，水合时使用服务端的值。
store 的状态必须可以序列化成 JSON。
