# WebMCP

通过可选模块 `@mantou/gem/lib/webmcp`，直接从 Gem 组件注册页面工具。GemKit 仍然提供相同的装饰器，已有应用无需改动导入。

```ts
import { GemElement } from '@mantou/gem';
import { agentTool } from '@mantou/gem/lib/webmcp';

class SettingsElement extends GemElement {
  /** 打开指定的设置面板 */
  @agentTool()
  openSettings(tab: 'general' | 'account') {}

  /** 读取文章 */
  @agentTool({ signal: true, annotations: { readOnlyHint: true, untrustedContentHint: true } })
  async readArticle(url: string, signal: AbortSignal) {
    return (await fetch(url, { signal })).text();
  }
}
```

组件挂载时注册工具，卸载时取消注册。长耗时操作可以使用字面量 `signal: true`，并声明最后一个 `AbortSignal` 参数。浏览器取消执行或组件卸载时会触发该信号；它不属于工具的输入 schema。

工具名称默认是方法名的 kebab-case 形式。在 unplugin-gem 中启用 `agentTool: true` 后，编译器根据 JSDoc 和参数类型生成描述和 schema，并排除取消信号参数。单个对象参数直接接收工具输入；多个位置参数按生成的参数名映射。不使用编译器时，可以手动设置 schema 和位置参数的 `parameters`（只有信号参数时为空数组）。

`annotations` 支持 WebMCP 原生的提示，例如 `readOnlyHint`、`untrustedContentHint` 和 `consequentialHint`。这些只是对客户端的提示，不能代替应用的输入校验和权限检查。

也可以使用 `registerAgentTool(tool)` 手动注册，返回的函数用于取消注册。手动注册工具的回调可以接收可选的执行上下文及其 `signal`。浏览器不支持 WebMCP 时安全地跳过注册。
