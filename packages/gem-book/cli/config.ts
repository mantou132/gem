import type { LinkItem, SiteConfig } from '../app/lib/types.ts';

/** Configuration file `gem-book.cli.json` */
export interface GemBookConfig {
  /** Website title, defaulting to `title` from `package.json` or the directory name. */
  title?: string;
  /** Path to the icon (relative to project directory) or URL */
  icon?: string;
  /** Documents are organized in subdirectories by language, for example `docs/en`, `docs/zh`. */
  i18n?: boolean;
  /** Document language for a single-language site, or the default language for a multilingual site. */
  fallbackLanguage?: string;
  /** GitHub or GitLab repository URL, defaulting to git's `origin` */
  github?: string;
  /** Edit link uses the branch, defaulting to the current branch. */
  sourceBranch?: string;
  /** Keep the sorting number in the filename in the link. */
  displayRank?: boolean;
  /** Homepage (`README.md`) rendered with `hero` and `features`, sidebar not displayed */
  homeMode?: boolean;
  /**
   * Old version, new version comes first, e.g. `["v2", "v1"]`, documentation is placed in a version-specific directory under the docs directory (e.g. `docs/v1/en`).
   * Page URL is `/en/v1/guide`. The latest version of the documentation remains unchanged.
   */
  versions?: string[];
  /**
   * Ignored documents or directories relative to the language directory. Rules without `/` match names in any directory.
   * `*` matches any character in a name, `**` matches any level of directory, for example `["drafts", "*.draft.md", "guide/**"]`
   */
  ignored?: string[];
  /** Links in navigation; external links appear on the right, and icons are displayed when the title is `github` or similar. */
  nav?: LinkItem[];
  /** Footer, Markdown format */
  footer?: string;
  /** The name of the built-in theme (e.g. `dark`) or the path to the theme file */
  theme?: string;
  /**
   * Global plugin module paths (relative to project directory) or package names, bundled with the website.
   * Elements that can be defined for direct use within a document, such as `["docs/plugins/hello.ts"]`
   */
  plugins?: string[];
  /** Global variable, `<gbp-var>` usage */
  global?: Record<string, unknown>;
  /** Search, Algolia DocSearch configuration or `local` (local search) */
  docsearch?: SiteConfig['docsearch'];
  /** Gitalk comments */
  comment?: SiteConfig['comment'];
  /**
   * Path prefix mapping used by plugins like `<gbp-raw>` for `src` and `<gbp-api>` when reading parent classes.
   * For example, map package names to source code directories: `{ "@mantou/tap-ui/": "node_modules/@mantou/tap-ui/src/" }`
   */
  importMap?: Record<string, string>;
  /** Google Analytics ID */
  ga?: string;
  /** The website URL, for example `https://book.gemjs.org`, outputs `sitemap.xml` during build. */
  site?: string;
  /** Development server port */
  port?: number;
}
