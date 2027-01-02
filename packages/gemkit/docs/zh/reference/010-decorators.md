# 元素装饰器

Gemkit 自动导入 `server`、`ssr`、`lazy` 和 `client`。`stream` 需要从 `@mantou/gemkit` 导入。
Gem 的 WebMCP 装饰器 `agentTool` 直接从 `@mantou/gem/lib/agent` 自动导入。

## server

把类标记为纯服务端元素。

```ts
@server()
class ServerOnly extends GemElement {}
```

## ssr

标记在方法或字段上时，在服务端渲染时执行并等待完成，执行后的元素状态会输出到页面（仅支持 JSON 值）。
恢复了 SSR 状态的元素在首轮客户端副作用中跳过执行。

## lazy

```ts
lazy(options?: { on?: 'interaction' | 'load' | 'visible' }): ClassDecorator
```

保留服务端的 HTML，直到客户端加载代码并水合。`on` 默认是 `'interaction'`。

## stream

```ts
stream(): ClassDecorator
```

标记含有 `@ssr()` 异步成员的元素类，可选搭配类装饰器 `@server()` 或 `@lazy()`。
没有 SSR 追踪的任务时，元素正常渲染。普通元素须在文档解析完成后注册。
开启 `nativeStreaming` 后，用首次渲染的模板占位，异步任务完成后替换整个元素。
参见[服务端元素](../guide/008-server-elements.md)。

## client

```ts
client(): ClassDecorator
```

只在客户端渲染。服务端输出标签，客户端正常渲染，不水合。服务端构建时模块会被替换成空模块。
