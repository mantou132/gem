# Gem plugin for SWC

- auto import
- support [memo getter](https://github.com/tc39/proposal-decorators/issues/509#issuecomment-2226967170)
- fill `@agentTool()` from JSDoc and parameter types (enable with `agentTool: true`)
- support [top `&:hover`](https://github.com/w3c/csswg-drafts/issues/11000#issuecomment-2943322835) in shadow dom (expect only using `&` in selectors)
- support minify style
- support minify html
- resolve full path (for esm)
- support module level resource preload (`?preload`, depends on `?url` and top-level await; only rewritten to `?url` in the `"server"` build of `ssr`)
- support SSR (`ssr`), e.g. add key to module level `createStore` to sync store values to the client, add key to module level `createTheme` to keep CSS variable names the same on the server and the client; set `"client"` / `"server"` for the build to rewrite `@server()` / `@lazy()` elements in the client build and `@client()` elements in the server build
- support hmr (experimental; `true` / `"webpack-hot"` emit `import.meta.webpackHot`. Use `unplugin-gem` to inject `@mantou/gem/helper/hmr` and select the matching target)

# Example

```json
{
  "$schema": "https://swc.rs/schema.json",
  "jsc": {
    "target": "es2024",
    "parser": { "syntax": "typescript", "decorators": true },
    "transform": { "decoratorVersion": "2023-11" },
    "experimental": {
      "runPluginFirst": true,
      "plugins": [
        [
          "swc-plugin-gem",
          {
            "autoImport": {
              "extends": "gem",
              "members": {
                "test": ["test"]
              }
            },
            "autoImportDts": true,
            "agentTool": true,
            "selectorCompatible": true,
            "styleMinify": true,
            "htmlMinify": true,
            "preload": true,
            "resolvePath": true,
            "ssr": true,
            "hmr": true
          }
        ]
      ]
    }
  }
}
```

# Notes

- `memo getter` transform default enabled, only works when decorators are still in native decorator AST form:
  - use native decorators, or
  - ensure this plugin runs before decorator downlevel transform (e.g. enable `runPluginFirst: true` in the toolchain that supports it).
