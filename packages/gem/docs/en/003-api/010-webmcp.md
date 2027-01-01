# WebMCP

Register page tools directly from Gem components with the optional `@mantou/gem/lib/webmcp` module. GemKit continues to expose the same decorator for existing applications.

```ts
import { GemElement } from '@mantou/gem';
import { agentTool } from '@mantou/gem/lib/webmcp';

class SettingsElement extends GemElement {
  /** Open the settings panel on a specific tab */
  @agentTool()
  openSettings(tab: 'general' | 'account') {}

  /** Read an article */
  @agentTool({ signal: true, annotations: { readOnlyHint: true, untrustedContentHint: true } })
  async readArticle(url: string, signal: AbortSignal) {
    return (await fetch(url, { signal })).text();
  }
}
```

Tools register when the element mounts and unregister when it unmounts. For long-running work, use literal `signal: true` and declare a final `AbortSignal` parameter. It receives cancellation from the browser or element unmount, without adding an argument to the tool input schema.

Tool names default to the kebab-case method name. Enable `agentTool: true` in unplugin-gem to generate descriptions and schemas from JSDoc and parameter types. For cancellation-aware methods, the compiler excludes the trailing signal. A single object input is passed directly to the method; positional inputs use the generated parameter names. If the compiler is not used, provide the schema and, for positional arguments, `parameters` manually (an empty array for a signal-only method).

The optional `annotations` object describes native WebMCP hints such as `readOnlyHint`, `untrustedContentHint` and `consequentialHint`. These are client hints, not permission enforcement. Validate inputs and authorize operations in your application.

Use `registerAgentTool(tool)` for manual registration; it returns a teardown function. Manual tool callbacks can use the optional execution context's `signal`. Unsupported browsers safely skip registration.
