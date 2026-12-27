import { defineConfig } from '@rsbuild/core';

export default defineConfig(() => ({
  html: {
    template: './src/template.html',
  },
  source: {
    // Triggers an update
    preEntry: './src/manifest.json',
    entry: {
      test: './src/test.ts',
      sidebarpanel: './src/sidebarpanel.ts',
      devtools: './src/devtools.ts',
      // not support module
      content: {
        import: './src/content.ts',
        html: false,
      },
    },
  },
  output: {
    copy: [{ from: './src/manifest.json' }],
    distPath: {
      root: 'extension',
      js: '.',
    },
    filename: {
      js: '[name].js',
    },
    dataUriLimit: 0,
    sourceMap: true,
  },
  // rsbuild 2.0: rename `performance.chunkSplit` to top-level `splitChunks`
  splitChunks: {},
  resolve: {
    alias: {
      src: '',
    },
  },
}));
