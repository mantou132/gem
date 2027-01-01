# 元素装饰器

Gemkit 自动导入 `server`、`lazy`、`client` 和 `agentTool`。`stream` 需要从 `@mantou/gemkit` 导入。

## server

把类标记为纯服务端元素，或者让方法、字段在服务端渲染时执行。

```ts
@server()
class ServerOnly extends GemElement {}
```

标记在成员上时，它在服务端渲染时执行，状态会输出到页面。结果必须可以序列化成 JSON。

## lazy

```ts
lazy(options?: { on?: 'interaction' | 'load' | 'visible' }): ClassDecorator
```

保留服务端的 HTML，直到客户端加载代码并水合。`on` 默认是 `'interaction'`。

## stream

```ts
stream(): ClassDecorator
```

可单独使用，也可与类装饰器 `@server()` 或 `@lazy()` 组合。普通元素须在文档解析完成后注册。开启 `nativeStreaming` 后，用首次渲染的模板占位，异步任务完成后替换整个元素。
参见[服务端元素](../guide/008-server-elements.md)。

## client

```ts
client(): ClassDecorator
```

只在客户端渲染。服务端输出标签，客户端正常渲染，不水合。服务端构建时模块会被替换成空模块。

## agentTool

GemKit 从 Gem 的可选模块 `@mantou/gem/lib/webmcp` 重新导出此装饰器。使用 `{ signal: true }` 和最后一个 `AbortSignal` 参数可以取消长耗时操作，`annotations` 用于声明 WebMCP 原生提示。

```ts
agentTool(options?: AgentToolOptions): MethodDecorator
```

将 `GemElement` 的方法注册为 WebMCP 工具（`document.modelContext.registerTool`）：元素挂载时注册，卸载时通过
`AbortSignal` 自动注销（环境不支持 WebMCP 时不做任何操作）。

`name` 默认取方法名的 kebab-case；`description` 默认由 `swc-plugin-gem` 在构建时从方法的 JSDoc 摘要填充（无 JSDoc 时回退为 `name`）；
`inputSchema` 默认由参数类型生成（运行时回退为 `{ type: 'object', properties: {} }`）。方法只有一个对象参数时直接接收工具入参，否则按参数名映射到位置参数。

```ts
class SettingsElement extends GemElement {
  /** 打开设置面板的指定标签页 */
  @agentTool()
  openSettings(tab: 'general' | 'account') {}
}
```
