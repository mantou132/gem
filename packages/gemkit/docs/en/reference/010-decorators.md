# Element decorators

Gemkit auto-imports `server`, `ssr`, `lazy` and `client`. Import `stream` from `@mantou/gemkit`.
Gem's WebMCP `agentTool` decorator is auto-imported directly from `@mantou/gem/lib/agent`.

## server

Marks a class as a server-only element.

```ts
@server()
class ServerOnly extends GemElement {}
```

## ssr

Marks a method or field to run and be awaited during server rendering. The element state after execution is
serialized (JSON values only), and the first client effect pass skips the member when that state is restored.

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

Mark a class with an asynchronous `@ssr()` member; class-level `@server()` or `@lazy()` is optional.
Without an SSR-tracked task, the element renders normally. Register ordinary elements after parsing.
With `nativeStreaming` enabled, the initial template holds the place of the async element until its replacement arrives. See [server elements](../guide/008-server-elements.md).

## client

```ts
client(): ClassDecorator
```

Renders the element only on the client. The server outputs the tag, and the client renders without
hydration. The module is replaced with an empty module in the server build.
