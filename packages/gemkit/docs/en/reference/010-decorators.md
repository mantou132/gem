# Element decorators

Gemkit auto-imports `server`, `lazy`, `client` and `agentTool`. Import `stream` from `@mantou/gemkit`.

## server

Marks a class as a server-only element, or a method or field to run during server rendering.

```ts
@server()
class ServerOnly extends GemElement {}
```

`@server()` on a member runs it during server rendering and serializes its state. The result must be
JSON-serializable.

## lazy

```ts
lazy(options?: { on?: 'interaction' | 'load' | 'visible' }): ClassDecorator
```

Keeps the server HTML until the client loads the element code and hydrates. `on` defaults to
`'interaction'`.

## stream

```ts
stream(): ClassDecorator
```

Use alone or alongside `@server()` or `@lazy()`. Register ordinary elements after parsing. With `nativeStreaming` enabled, the initial template holds the place
of the async element until its replacement arrives. See [server elements](../guide/008-server-elements.md).

## client

```ts
client(): ClassDecorator
```

Renders the element only on the client. The server outputs the tag, and the client renders without
hydration. The module is replaced with an empty module in the server build.

## agentTool

GemKit re-exports the decorator from Gem's optional `@mantou/gem/lib/webmcp` module.

```ts
agentTool(options?: AgentToolOptions): MethodDecorator
```

Registers a `GemElement` method as a WebMCP tool (`document.modelContext.registerTool`) when the element
mounts and unregisters it via `AbortSignal` on unmount (no-op when WebMCP is unavailable).

`name` defaults to the kebab-case method name, `description` defaults to the method's JSDoc summary (filled
at build time by `swc-plugin-gem`, falling back to `name`), and `inputSchema` is generated from parameter
types (falling back to `{ type: 'object', properties: {} }`). When the method takes a single object parameter,
it receives the tool input directly; otherwise positional arguments are mapped by parameter name. Pass
`{ signal: true }` with a trailing `AbortSignal` parameter to cancel long-running work, and use
`annotations` for native WebMCP hints.

```ts
class SettingsElement extends GemElement {
  /** Open the settings panel on a specific tab */
  @agentTool()
  openSettings(tab: 'general' | 'account') {}
}
```
