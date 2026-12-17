# gem-analyzer

Static analyzer for [Gem](https://gemjs.org) custom element source files powered by `tsrs`. Extracts element metadata (`ElementDetail`) and module exports (`ExportDetail`) for tools like `gem-book` and `@mantou/gem-port`.

## Install

```bash
npm install gem-analyzer
```

## Usage

```ts
import { Analyzer } from 'gem-analyzer';

const analyzer = new Analyzer({ cwd: process.cwd() });
try {
  const { elements, exports } = analyzer.analyze('./src/my-element.ts');
  console.log(elements, exports);
} finally {
  analyzer.close();
}
```

## TODO

- cli
- Run in the browser: use [`@tsrs/wasm`](https://github.com/oxc-project/tsrs/blob/main/npm/tsrs-wasm/README.md) when it provides the API (AST and checker), it currently only provides `tsc`
