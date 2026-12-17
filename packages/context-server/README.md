# gem-context-server

Model Context Protocol (MCP) stdio server that serves [Gem](https://gemjs.org) and [Gemkit](https://gemkit.gemjs.org) documentation to AI coding clients (Zed, Cursor, Claude Code, etc.).

## Usage

Add the server to your MCP client configuration:

```json
{
  "mcpServers": {
    "gem": {
      "command": "npx",
      "args": ["-y", "gem-context-server"]
    }
  }
}
```

## Capabilities

- **Resources**: `docs://gem/all`, `docs://gemkit/all`
- **Tool**: `search-gem-docs` — full-text search across Gem and Gemkit docs
- **Prompts**: `gem-help`, `learn-gem`, `debug-gem`

## License

MIT
