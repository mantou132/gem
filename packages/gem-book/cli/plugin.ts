import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { pluginGemkit } from '@mantou/gemkit/plugin';
import type { RsbuildPlugin, RsbuildPlugins } from '@rsbuild/core';

import { defaultTheme, toThemeProp } from '../app/lib/default-theme.ts';
// https://developers.google.com/search/docs/advanced/crawling/localized-versions#language-codes
import langNames from '../app/lib/lang.json' with { type: 'json' };
import type { SiteConfig } from '../app/lib/types.ts';
import type { GemBookConfig } from './config.ts';

/** Pages, elements, and language files built into gem-book */
const appDir = fileURLToPath(new URL('../app', import.meta.url));

/** Generated gemkit source code directory within the project directory. */
const SRC_DIR = '.gem-book';

const resolveDir = (specifier: string) => path.dirname(fileURLToPath(import.meta.resolve(specifier)));

const isURL = (s: string) => /^(https?:)?\/\//.test(s);

const toPosix = (file: string) => file.replaceAll(path.sep, '/');

/** Relative paths used for importing files within the generated module */
const toImportPath = (from: string, file: string) => {
  const rel = toPosix(path.relative(from, file));
  return JSON.stringify(rel.startsWith('.') ? rel : `./${rel}`);
};

const writeIfChanged = (file: string, content: string) => {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content) return;
  fs.writeFileSync(file, content);
};

// The property value may contain `>`, for example `<gbp-example>` with `props='{"@click": "() => {}}'`.
const PLUGIN_TAG_REG = /<gbp-(import|example)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

const getAttr = (attrs: string, name: string) => attrs.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] || '';

/** Markdown files in the document directory. The document directory may be the project directory */
const getMdFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name.startsWith('.') ? [] : getMdFiles(file);
    return entry.name.endsWith('.md') ? [file] : [];
  });

const applyImportMap = (importMap: Record<string, string>, specifier: string) => {
  const prefix = Object.keys(importMap).find((key) => specifier.startsWith(key));
  return prefix && importMap[prefix] + specifier.slice(prefix.length);
};

/**
 * When `GEM_BOOK_REPLACE` is triggered, esm.sh module uses `importMap` to replace with local files, for example, directly using source code during UI library development.
 * `https://esm.sh/duoyun-ui@1/elements/button` => `duoyun-ui/elements/button`
 */
function replaceUrl(rootPath: string, importMap: Record<string, string>, url: string) {
  const { host, pathname } = new URL(url);
  if (host !== 'esm.sh') return;
  const mapped = applyImportMap(importMap, pathname.slice(1).replace(/^((?:@[^/]+\/)?[^/@]+)@[^/]+/, '$1'));
  if (!mapped) return;
  const base = path.resolve(rootPath, mapped);
  return ['.ts', '.js', '/index.ts', '']
    .map((ext) => base + ext)
    .find((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile());
}

/**
 * The `<gbp-import>` imports local files, where the key is the `src` used in server-side rendering (relative path from project directory).
 * `src` relative to the document (starting with `.`) or project directory, `dependencies` specifying the version, e.g. `canvas-confetti, lodash@4`.
 * During `replace`, there are still ESM.js modules from esm.sh in `<gbp-import>` and `<gbp-example>`, with the key being the URL.
 */
function getLocalImports(rootPath: string, docsDir: string, importMap: Record<string, string>, replace: boolean) {
  const imports = new Map<string, string>();
  const replaced = new Set<string>();
  const versions: Record<string, string> = {};
  for (const file of getMdFiles(docsDir)) {
    for (const [, tag, attrs] of fs.readFileSync(file, 'utf8').matchAll(PLUGIN_TAG_REG)) {
      const src = getAttr(attrs, 'src');
      // The `<gbp-example>` can have multiple modules.
      const srcList = (tag === 'example' ? src.split(',') : [src]).map((e) => e.trim()).filter(Boolean);
      for (const item of srcList) {
        if (isURL(item)) {
          const target = replace && replaceUrl(rootPath, importMap, item);
          if (target) {
            imports.set(item, target);
            replaced.add(target);
          }
          continue;
        }
        if (tag !== 'import') continue;
        const target = item.startsWith('.')
          ? path.resolve(path.dirname(file), item)
          : path.resolve(rootPath, applyImportMap(importMap, item) || item);
        // The example in the code block may not exist.
        if (fs.existsSync(target)) imports.set(toPosix(path.relative(rootPath, target)), target);
      }
      for (const dep of getAttr(attrs, 'dependencies').split(',')) {
        const [name, version] = dep.trim().split(/(?<=.)@/);
        if (name && version) versions[name] = version;
      }
    }
  }
  return { imports, replaced, versions };
}

/** Package name, for example `@scope/name/sub` => `@scope/name` */
const getPackageName = (specifier: string) =>
  specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/');

/**
 * The `<gbp-import>` module is bundled with the website and uses the website's Gem. All other dependencies are loaded from esm.sh. The project does not require installation.
 * Files imported from the same directory are treated the same.
 */
const externalDeps =
  (dirs: string[], versions: Record<string, string>) =>
  async ({ request, contextInfo }: { request?: string; contextInfo?: { issuer: string } }) => {
    const issuer = contextInfo?.issuer;
    // The website's Gem, plugin API, and compiled generation helper functions require packaging.
    if (
      !request ||
      !issuer ||
      /^[./$]|^@mantou\/|^gem-book\/plugin|^@swc\/helpers\/|^node:/.test(request) ||
      isURL(request)
    )
      return;
    if (/[\\/](node_modules|\.gem-book|\.gemkit)[\\/]/.test(issuer)) return;
    if (!dirs.some((dir) => issuer.startsWith(dir + path.sep))) return;
    const name = getPackageName(request);
    const version = versions[name];
    return `import https://esm.sh/${version ? `${name}@${version}` : name}${request.slice(name.length)}`;
  };

/** Site plugin: files or packages in the project */
const resolvePlugin = (rootPath: string, plugin: string) => {
  const file = path.resolve(rootPath, plugin);
  return fs.existsSync(file) ? file : plugin;
};

/**
 * gemkit imports `app.ts` at the entry points of client and server: imports the full-site plugins.
 * Register the local `<gbp-import>` module for lazy loading. The key matches the server-rendered `src`.
 */
function generateApp(srcDir: string, plugins: string[], localImports: Map<string, string>) {
  const imports = plugins.map(
    (plugin) => `import ${path.isAbsolute(plugin) ? toImportPath(srcDir, plugin) : JSON.stringify(plugin)};`,
  );
  const registers = [...localImports].map(
    ([key, file]) => `localImports.set(${JSON.stringify(key)}, () => import(${toImportPath(srcDir, file)}));`,
  );
  const lines = [`import { localImports } from ${toImportPath(srcDir, path.join(appDir, 'lib/imports'))};`, ...imports];
  if (registers.length) lines.push('', ...registers);
  writeIfChanged(path.join(srcDir, 'package.json'), '{ "type": "module", "sideEffects": true }\n');
  writeIfChanged(path.join(srcDir, 'app.ts'), `${lines.join('\n')}\n`);
}

export interface GemBookOptions extends Omit<GemBookConfig, 'title' | 'theme' | 'port'> {
  /** Document directory, relative to the project directory, also serves as the static resources directory. */
  docsDir: string;
  title: string;
  /** The value of the theme, overriding the default theme */
  theme?: Partial<typeof defaultTheme>;
}

/**
 * Output the data file from the `llms` page as `llms.txt`, `llms-full.txt`, and as individual `.md` files for each page.
 * When multilingual, the `llms.txt` in the root directory defaults to the primary language.
 */
function writeLlms(webDir: string, languages: string[], defaultLanguage: string, i18n: boolean) {
  for (const lang of languages) {
    const langDir = i18n ? path.join(webDir, lang) : webDir;
    const dataDir = path.join(langDir, 'llms');
    const data = JSON.parse(fs.readFileSync(path.join(dataDir, '__data.json'), 'utf8')).data['gemkit-page-llms'];
    const files: Record<string, string> = { ...data.pages, '/llms.txt': data.index, '/llms-full.txt': data.full };
    if (i18n) {
      files[`/${lang}/llms.txt`] = data.index;
      files[`/${lang}/llms-full.txt`] = data.full;
      if (lang !== defaultLanguage) {
        delete files['/llms.txt'];
        delete files['/llms-full.txt'];
      }
    }
    for (const [pathname, content] of Object.entries(files)) {
      const file = path.join(webDir, pathname);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
    fs.rmSync(dataDir, { recursive: true });
  }
  // Page for redirection without language prefix
  if (i18n) fs.rmSync(path.join(webDir, 'llms'), { recursive: true, force: true });
}

/** Subdirectories in the documentation directory named with language codes */
const getLanguages = (docsDir: string) =>
  fs
    .readdirSync(docsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name in langNames)
    .map(({ name }) => name);

/** HTML template with theme variables and page-level styles directly written in the template, effective during server-side rendering. */
const getTemplate = (theme: typeof defaultTheme) => `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="theme-color" content="${theme.backgroundColor}">
    <title></title>
    <style>
      :root {
        ${Object.entries(theme)
          .map(([key, value]) => `${toThemeProp(key)}: ${value};`)
          .join('\n        ')}
      }
      html {
        color-scheme: var(--gem-book-color-scheme);
        background: var(--gem-book-background-color);
        color: var(--gem-book-text-color);
        font: 16px/1.7 var(--gem-book-font);
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
      }
      body {
        margin: 0;
      }
      ::selection {
        background: rgb(from var(--gem-book-primary-color) r g b / 0.3);
      }
      :where(:focus-visible) {
        outline: 2px solid var(--gem-book-primary-color);
        outline-offset: -2px;
      }
    </style>
  </head>
  <body>
    <!--gemkit-body-->
  </body>
</html>
`;

/**
 * Generate gemkit source code directory: export pages from gem-book, language files generated based on document language.
 * Cannot directly use the `app` directory since the language is determined by the project's documentation.
 */
function generateSrc(srcDir: string, languages: string[], theme: typeof defaultTheme) {
  fs.rmSync(srcDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(srcDir, 'pages'), { recursive: true });
  fs.mkdirSync(path.join(srcDir, 'locales'));
  // The generated content does not need to be submitted.
  fs.writeFileSync(path.join(srcDir, '.gitignore'), '*\n');
  fs.writeFileSync(path.join(srcDir, 'index.html'), getTemplate(theme));
  for (const file of fs.readdirSync(path.join(appDir, 'pages'))) {
    const target = path
      .relative(path.join(srcDir, 'pages'), path.join(appDir, 'pages', file))
      .replaceAll(path.sep, '/');
    const specifier = JSON.stringify(target.replace(/\.ts$/, ''));
    // `*.server.ts` has no default export
    const content = file.includes('.server.')
      ? `export * from ${specifier};\n`
      : `export { default } from ${specifier};\n`;
    fs.writeFileSync(path.join(srcDir, 'pages', file), content);
  }
  for (const lang of languages) {
    const file = path.join(appDir, 'locales', `${lang}.json`);
    const source = fs.existsSync(file) ? file : path.join(appDir, 'locales', 'en.json');
    fs.copyFileSync(source, path.join(srcDir, 'locales', `${lang}.json`));
  }
}

export function pluginGemBook(options: GemBookOptions): RsbuildPlugins {
  const {
    docsDir,
    title,
    i18n = false,
    fallbackLanguage,
    icon,
    nav = [],
    footer = '',
    theme = {},
    global = {},
    importMap = {},
  } = options;
  // The gemkit plugin needs to specify the files to be processed by unplugin-gem at creation time. The Rsbuild project directory defaults to `cwd`.
  const rootPath = process.cwd();
  const docs = path.resolve(rootPath, docsDir);
  const plugins = (options.plugins || []).map((plugin) => resolvePlugin(rootPath, plugin));
  // Local modules added during development require a restart to be processed by unplugin-gem.
  // Use source code while developing a UI library, for example `GEM_BOOK_REPLACE=true gem-book docs`
  const replace = !!process.env.GEM_BOOK_REPLACE;
  const { imports: localImports, replaced, versions } = getLocalImports(rootPath, docs, importMap, replace);
  const localFiles = [...localImports.values()];
  // The source code uses dependencies installed by the project.
  const externals = externalDeps(
    [...new Set(localFiles.filter((file) => !replaced.has(file)).map((file) => path.dirname(file)))],
    versions,
  );
  // The source code imports from other files also need to be processed by unplugin-gem. Pnpm packages are symbolic links and should use real paths.
  const replacedDirs = replace
    ? Object.values(importMap).flatMap((dir) => {
        const target = path.resolve(rootPath, dir);
        return fs.existsSync(target) ? [fs.realpathSync(target)] : [];
      })
    : [];
  const plugin: RsbuildPlugin = {
    name: 'gem-book',
    setup(api) {
      const srcDir = path.join(rootPath, SRC_DIR);
      // Single-language sites keep documents at the root.
      const languages = i18n ? getLanguages(docs) : [fallbackLanguage || 'en'];
      generateSrc(srcDir, languages, { ...defaultTheme, ...theme });
      generateApp(srcDir, plugins, localImports);
      // Update when inserting or removing `<gbp-import>` in the document.
      if (api.context.action === 'dev') {
        const watcher = fs.watch(docs, { recursive: true }, (_, filename) => {
          if (filename?.endsWith('.md'))
            generateApp(srcDir, plugins, getLocalImports(rootPath, docs, importMap, replace).imports);
        });
        api.onCloseDevServer(() => watcher.close());
      }
      const iconFile = icon && !isURL(icon) ? path.resolve(rootPath, icon) : undefined;
      const config: SiteConfig = {
        title,
        // Output the map icon as favicon to the root directory.
        icon: iconFile ? `/${path.basename(iconFile)}` : icon,
        i18n,
        displayRank: !!options.displayRank,
        homeMode: !!options.homeMode,
        versions: options.versions || [],
        github: options.github,
        sourceBranch: options.sourceBranch || 'main',
        docsearch: options.docsearch,
        comment: options.comment,
        // Do not count during development
        ga: api.context.action === 'build' ? options.ga : undefined,
      };
      const webDir = path.join(rootPath, 'dist/web');
      // Consistent with gemkit's default language
      const defaultLanguage = fallbackLanguage || (languages.includes('en') ? 'en' : languages[0]);
      // To be executed after gemkit prerendering
      api.onAfterBuild({ order: 'post', handler: () => writeLlms(webDir, languages, defaultLanguage, i18n) });
      api.modifyRsbuildConfig((userConfig, { mergeRsbuildConfig }) =>
        mergeRsbuildConfig(userConfig, {
          source: {
            define: {
              __GEM_BOOK_PROJECT_DIR__: JSON.stringify(rootPath),
              __GEM_BOOK_DOCS_DIR__: JSON.stringify(docs),
              // Objects require parentheses; otherwise `{...}.title` cannot be parsed.
              __GEM_BOOK_CONFIG__: `(${JSON.stringify(config)})`,
              __GEM_BOOK_NAV__: JSON.stringify(nav),
              __GEM_BOOK_FOOTER__: JSON.stringify(footer),
              __GEM_BOOK_GLOBAL__: `(${JSON.stringify(global)})`,
              __GEM_BOOK_IMPORT_MAP__: `(${JSON.stringify(importMap)})`,
              __GEM_BOOK_IGNORED__: JSON.stringify(options.ignored || []),
            },
          },
          html: { favicon: iconFile || icon },
          resolve: {
            // The generated module is in the project directory, and the project might not have installed these dependencies.
            alias: {
              '@mantou/gem': resolveDir('@mantou/gem'),
              // Plugin's API; the project might not have the gem-book installed (e.g., using `npx`)
              'gem-book/plugin$': path.join(appDir, 'plugin.ts'),
              'gem-book/plugin/server$': path.join(appDir, 'plugin.server.ts'),
              '@mantou/gemkit$': fileURLToPath(import.meta.resolve('@mantou/gemkit')),
              '@mantou/gemkit/client$': fileURLToPath(import.meta.resolve('@mantou/gemkit/client')),
              '@mantou/gemkit/internal$': fileURLToPath(import.meta.resolve('@mantou/gemkit/internal')),
              '@mantou/gemkit/internal/server$': fileURLToPath(import.meta.resolve('@mantou/gemkit/internal/server')),
            },
          },
          // Resources referenced in the document are already rendered on the page and do not need to be output.
          server: {
            publicDir: { name: docs, ignore: ['**/*.md', '**/config.yml'] },
          },
          environments: {
            web: { output: { externals: [externals] } },
            node: {
              output: {
                externals: [
                  // Using `<gbp-api>`, not packable; the project may not have installed it.
                  Object.fromEntries(
                    ['tsrs/unstable/sync', 'tsrs/unstable/ast'].map((id) => [
                      id,
                      `commonjs ${fileURLToPath(import.meta.resolve(id))}`,
                    ]),
                  ),
                  // The server will not load.
                  externals,
                ],
              },
            },
          },
          dev: {
            // The document is not a module. After modification, refresh the page to re-render.
            watchFiles: { paths: docs, type: 'reload-page' },
            // Multiple examples simultaneously triggering lazy compilation will cause consecutive recompilations, leading to inconsistency between requested chunks and newly compiled ones, resulting in module loading failure.
            lazyCompilation: false,
          },
        }),
      );
    },
  };

  return [
    // Generate source code directory before gemkit generates routes
    plugin,
    pluginGemkit({
      srcDir: SRC_DIR,
      site: options.site,
      title,
      titleTemplate: `%s - ${title}`,
      defaultLanguage: fallbackLanguage,
      prefixDefaultLanguage: i18n,
      gem: {
        // For example, `<gbp-docsearch>` in the template
        autoImport: { elements: { 'gem-book': { 'gbp-*': '/elements/*' } } },
        include: [
          /[\\/]\.gem-book[\\/]/,
          /[\\/]\.gemkit[\\/]/,
          appDir,
          resolveDir('@mantou/gemkit'),
          // The local `<gbp-import>` module and the site-wide plugin
          ...localFiles,
          ...replacedDirs,
          ...plugins.filter((plugin) => path.isAbsolute(plugin)),
        ],
      },
    }),
  ];
}
