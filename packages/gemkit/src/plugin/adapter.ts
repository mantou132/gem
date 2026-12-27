import fs from 'node:fs';
import path from 'node:path';

/** Paths and HTML templates used when building and outputting platform files */
export interface AdapterContext {
  /** Project root directory */
  rootPath: string;
  /** Directory for page and source code, specified by the `srcDir` option */
  srcDir: string;
  /** `dist` */
  distDir: string;
  /** The client resources and prerendered files should be served as static files by the platform. */
  webDir: string;
  /** Server-side output product */
  serverDir: string;
  /** Pages with `revalidate` set have their prerendered files generated during build time, and `gemkit start` serves as the initial cache for ISR. */
  cacheDir: string;
  /**
   * Service-side function entrypoint (CommonJS, no external dependencies), exports named `createHandler(template)`
   * Return the result of `runtime` module's `createHandler`.
   */
  handlerFile: string;
  /** HTML template, passed to the platform's entry point `createHandler(template)` */
  template: string;
}

/**
 * Deployment platform: prerendered files are served as static files by the platform, while other requests are handled by platform functions.
 *
 * @example
 * ```ts
 * pluginGemkit({ adapter: cloudflare() })
 * ```
 */
export interface GemkitAdapter {
  name: string;
  /**
   * Runtime module, can be a package name or absolute path. Bundled during server-side build.
   * Export `createHandler(renderer, template)`, returning the handler function required by the platform.
   * Typically uses `@mantou/gemkit/handler`'s `createFetchHandler`
   */
  runtime: string;
  /** Emit platform-specific files after the build. */
  write(ctx: AdapterContext): void | Promise<void>;
}

/** Write to file, create directory if it does not exist. */
export const writeFile = (file: string, content: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};

/** Import the path of the server-side built `createHandler` in the entry point. */
export const importPath = (from: string, file: string) => JSON.stringify(path.relative(from, file));
