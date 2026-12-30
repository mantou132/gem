# 服务端模块

在页面或布局旁边的同名 `*.server.ts` 中导出以下内容。可以用[路由类型](./011-generated.md#路由类型)标注处理函数。

## load

```ts
export function load(ctx: ServerContext<P>): unknown | Promise<unknown>;
```

返回可以序列化成 JSON 的数据。它作为 `data` 传给页面或者布局的 `load`，没有 `load` 选项时直接使用。
可以调用 [`redirect`](./006-request.md#redirect)、[`error`](./006-request.md#error) 或者 [`notFound`](./006-request.md#notfound)。

## paths

```ts
export function paths(ctx: { lang: string }): Params[] | Promise<Params[]>;
```

预渲染动态路由使用的参数列表。由页面的服务端模块导出，默认每种语言调用一次。

## prerender

```ts
export const prerender = false;
```

关闭这个路由的预渲染。在布局中设置时对它下面的所有页面生效。

## ssr

```ts
export const ssr = false;
```

服务端不执行这个页面或者布局的模块（构建时替换成空模块），只输出空的 outlet，由客户端加载和渲染，
服务端的 `load` 仍然执行，数据输出在文档中。在布局中设置时对它下面的所有页面生效，
在根布局中设置时整个应用是单页应用，`src/app.ts` 也只在客户端执行。
构建时读取，所以只能写成字面量 `export const ssr = false`。见[渲染](../guide/010-rendering.md#只在客户端渲染)。

## localePrefix

```ts
export const localePrefix = false;
```

所有语言共用一个 URL。在布局中设置时，子路由也会继承这个选项。Gemkit 在构建时读取这条字面量声明，
只用默认语言调用 [`paths`](#paths)。见[国际化](../guide/009-i18n.md#没有前缀的路径)。

## actions

```ts
export const actions: Record<
  string,
  (ctx: ServerContext) => unknown | Promise<unknown>
>;
```

处理 `POST <页面路径>?/<name>`。表单的 `action="?/login"` 调用 `actions.login`，
同一个表单中带 `formaction="?/logout"` 的提交按钮调用 `actions.logout`。
返回可以序列化成 JSON 的值给 [`submitAction`](./007-actions.md#submitaction)，或者使用 `fail`、`redirect`、`error`、`notFound`。
在布局中定义时对其中的页面都有效，页面和内层布局的同名 action 覆盖外层的。

## revalidate

```ts
export const revalidate = 60;
```

增量静态再生成（ISR）的秒数。`gemkit start` 第一次请求时预渲染页面并缓存，过期后先返回旧内容，
在后台重新渲染。布局和页面都设置时使用最小的值。见[部署](../guide/011-deploy.md#增量静态再生成)。
