/**
 * Auto import configuration
 */
export type AutoImportConfig =
  | boolean
  | {
      /** `gem` or a JSON config path; the current config takes precedence */
      extends?: 'gem' | (string & {});
      /** Package -> member names or `[member, localName]` */
      members?: Record<string, Array<string | [string, string]>>;
      /** Package -> { tag pattern: path }, matched in order, e.g. `{ 'duoyun-ui': { 'dy-*': '/elements/*' } }` */
      elements?: Record<string, Record<string, string>>;
      /** Files (name, path suffix or glob) where members are not auto imported */
      excludeMemberFiles?: string[];
      /** Files (name, path suffix or glob) where elements are not auto imported, e.g. files defining same-named elements */
      excludeElementFiles?: string[];
    };

/**
 * HMR API emitted by the SWC transform.
 */
export type HmrTarget = 'webpack-hot' | 'import-meta-hot' | 'module-hot' | 'none';

/**
 * HMR runtime and entry injection options.
 */
export interface HmrOptions {
  /**
   * Runtime helper module, resolved from the project
   * @default '@mantou/gem/helper/hmr'
   */
  helper?: string;

  /**
   * HMR API emitted by the SWC transform.
   * @default The native API for the selected bundler (`webpack-hot` for webpack/Rspack,
   * `import-meta-hot` for the other supported bundlers).
   * Set to `none` to disable both the HMR transform and runtime injection.
   */
  target?: HmrTarget;

  /**
   * Entry names/paths to prepend the helper to,
   * matched against the entry name and its import paths
   */
  include?: string | RegExp | Array<string | RegExp>;

  /**
   * Entry and module names/paths to skip.
   * Defaults to skipping service worker / background / content script / SSR paths.
   */
  exclude?: string | RegExp | Array<string | RegExp>;
}

/**
 * Auto import .d.ts generation
 */
export type AutoImportDts = boolean | string;

/**
 * Plugin options matching swc-plugin-gem configuration
 */
export interface UnpluginGemOptions {
  /**
   * Files to transform
   */
  include?: string | RegExp | Array<string | RegExp>;

  /**
   * Files to skip
   */
  exclude?: string | RegExp | Array<string | RegExp>;

  /**
   * Minify CSS in css`` template literals
   * @default false
   */
  styleMinify?: boolean;

  /**
   * Minify HTML in html`/svg`/mathml` template literals
   * @default false
   */
  htmlMinify?: boolean;

  /**
   * Auto import Gem APIs
   * @default false
   * @example
   * ```ts
   * {
   *   autoImport: {
   *     extends: 'gem',
   *     members: {
   *       'my-package': ['myFunction']
   *     }
   *   }
   * }
   * ```
   */
  autoImport?: AutoImportConfig;

  /**
   * Fill `@agentTool()` from JSDoc and parameter types.
   *
   * Used by Gemkit. Disable it if the project does not use agent tools.
   * @default false
   */
  agentTool?: boolean;

  /**
   * Generate .d.ts file for auto imports
   * @default false
   * @example
   * ```ts
   * // true -> src/auto-import.d.ts
   * // string -> custom path
   * autoImportDts: 'src/types/auto-import.d.ts'
   * ```
   */
  autoImportDts?: AutoImportDts;

  /**
   * Resolve import paths to full ESM paths
   * @default false
   */
  resolvePath?: boolean;

  /**
   * Enable resource preloading with ?preload query, the module waits until the resource is loaded:
   * images get the URL, other resources get the `ArrayBuffer` content.
   * Rewritten to `?url` in the bundler, only resources supported by `?url` (e.g. images, fonts, media) work.
   * In the SSR server build only rewritten to `?url` without waiting, other resources get the URL.
   * Use `import()` to avoid blocking the importer, e.g. a popup image
   * @default false
   */
  preload?: boolean;

  /**
   * Enable HMR support (experimental)
   *
   * Turns on the SWC HMR transform and automatically injects
   * `@mantou/gem/helper/hmr` so you do not import the runtime yourself.
   *
   * Service worker / background / content script / SSR entries are skipped by
   * default. Node-targeted webpack, Rspack, and esbuild builds are also skipped.
   * @default false
   */
  hmr?: boolean | HmrOptions;

  /**
   * Support `&:hover` in shadow DOM and light DOM
   * Transform top-level (or in `:host`/`:scope`) `&:hover` to `:is(&:hover,:host(:hover))`,
   * `&:hover::after` to `:is(&:hover,:host(:hover))::after`
   * @default false
   */
  selectorCompatible?: boolean;

  /**
   * Support `@mantou/gem-ssr`, enable it in both the client and server builds:
   * - add key to module level `createStore` to sync store values to the client
   * - add key to module level `createTheme`/`createScopedTheme`/`createDecoratorTheme`
   *   so the CSS variable names are the same on the server and the client
   * - in the client build, replace `@server()` element classes with stubs and
   *   load `@lazy()` elements on demand
   * - in the server build, replace `@client()` element modules with empty modules
   * @default false
   */
  ssr?: boolean;
}
