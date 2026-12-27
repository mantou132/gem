import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Eta } from 'eta';

import { RESERVED_API_SEGMENTS } from '../constants';
import type { TitleOptions } from '../head';

export interface GemkitConfig extends TitleOptions {
  /**
   * Directory path for source code such as pages and language files, relative to the project root. May reside in a different package, for example, provided by the framework.
   * @default 'src'
   */
  srcDir?: string;
  /** Default language, no path prefix specified, defaults to `en` or the first language in `locales`. */
  defaultLanguage?: string;
  /** Main language pack file name for per-language directories, such as basic.json. */
  localeFile?: string;
  /** The default language also uses a path prefix, such as `/en/about`; paths without a prefix redirect to the default language. */
  prefixDefaultLanguage?: boolean;
  /**
   * The full website URL, for example `https://example.com`, configured to automatically output `<link rel="canonical">` on the server side.
   * Multilingual `<link rel="alternate" hreflang">` and automatically generate `sitemap.xml` after prerendering
   */
  site?: string;
  /** Stream @stream() elements as native HTML patches during request-time SSR. Defaults to false. */
  nativeStreaming?: boolean;
}

/**
 * Generation modules accessible via `$gemkit/*` can be imported. All other generation files are entry or internal modules, and importing them may cause side effects.
 */
const PUBLIC_MODULES = ['i18n', 'api', 'links'];

/** Mapping from `$gemkit/*` to generated files for use with alias and tsconfig `paths` */
export const getPublicModules = (genDir: string) =>
  Object.fromEntries(PUBLIC_MODULES.map((name) => [`$gemkit/${name}`, path.join(genDir, `${name}.ts`)]));

/** Alias for `<srcDir>`, element auto-imports require module paths instead of file paths */
export const SRC_ALIAS = 'src';

/** Query parameters added when importing `ssr = false` page and layout modules are replaced with an empty module during server-side build. */
export const CLIENT_QUERY = 'gemkit-client';

const CLIENT_BUILD_FILE = 'client-build.json';

/** Server-side modules for pages and layout */
interface ServerInfo {
  /** A similarly named `*.server.ts` */
  server?: string;
  /** Does server-side rendering occur? When the upper-level layout is `false`, it is also `false`. */
  ssr: boolean;
  localePrefix: boolean;
  /** `*.server.ts` might export `load` */
  load: boolean;
}

interface PageNode extends ServerInfo {
  pattern: string;
  /** The parameter name for `[...rest]` */
  rest?: string;
  /** Route parameter names, including `[...rest]` */
  params: string[];
  file: string;
  tag: string;
}

/** No `*.server.ts` file for a page module with the same name. Handle HTTP requests */
interface EndpointNode {
  pattern: string;
  /** The parameter name for `[...rest]` */
  rest?: string;
  /** Route parameter names, including `[...rest]` */
  params: string[];
  file: string;
}

interface LayoutNode extends ServerInfo {
  tag: string;
  file?: string;
  /** Route parameter name, excluding the subroute portion */
  params: string[];
  pages: PageNode[];
  /** Child layout and its corresponding path. The layout of the route group matches pages and paths of the child layout. */
  layouts: { patterns: string[]; layout: LayoutNode }[];
}

const MODULE_EXT = /\.[cm]?[jt]s$/;

const isModule = (name: string) => MODULE_EXT.test(name) && !/\.d\.[cm]?ts$|\.(test|spec)\./.test(name);

const isServerModule = (name: string) => /\.server\.[cm]?[jt]s$/.test(name);

const findModule = (dir: string, name: string) =>
  fs.readdirSync(dir).find((file) => isModule(file) && file.replace(MODULE_EXT, '') === name);

// Determined at build time, so it must be a literal.
const NO_LOCALE_PREFIX = /^export\s+const\s+localePrefix\s*=\s*false\b/m;
const SSR_FALSE = /^export\s+const\s+ssr\s*=\s*false\b/m;

// Consider exporting `load` when uncertain (e.g., `export *`).
const LOAD_EXPORT =
  /^export\s+(?:(?:const|let|var)\s+load\b|(?:async\s+)?function\s*\*?\s*load\b|\*)|^export\s*\{[^}]*\bload\b/m;

/** Pages or layouts with a matching `*.server.ts` file and its configuration inherit the configuration from the parent layout. */
const readServerInfo = (file: string, { ssr, localePrefix }: Pick<ServerInfo, 'ssr' | 'localePrefix'>): ServerInfo => {
  const dir = path.dirname(file);
  const serverFile = findModule(dir, `${path.basename(file).replace(MODULE_EXT, '')}.server`);
  if (!serverFile) return { ssr, localePrefix, load: false };
  const server = path.join(dir, serverFile);
  const code = fs.readFileSync(server, 'utf8');
  return {
    server,
    localePrefix: localePrefix && !NO_LOCALE_PREFIX.test(code),
    ssr: ssr && !SSR_FALSE.test(code),
    load: LOAD_EXPORT.test(code),
  };
};

const REST_NAME = /^\[\.\.\.(.+)\]$/;

// `[id]` -> `:id`, `[...rest]` -> `*`
function toSegment(name: string) {
  if (REST_NAME.test(name)) return '*';
  const param = name.match(/^\[(.+)\]$/);
  return param ? `:${param[1]}` : name;
}

/** Parameter names in file and directory names: `[id]` and `[...rest]` */
const toParams = (names: string[]) => names.flatMap((name) => /^\[(?:\.\.\.)?(.+)\]$/.exec(name)?.[1] ?? []);

/** Route composed of file and directory names; `rest` is the parameter name for `[...rest]`, and the `*` parameter is named `0` during matching. */
const toRoute = (names: string[]) => ({
  pattern: `/${names.map(toSegment).join('/')}`,
  rest: names.map((name) => REST_NAME.exec(name)?.[1]).find(Boolean),
  params: toParams(names),
});

function toTag(type: 'page' | 'layout', relPath: string) {
  const name = relPath
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `gemkit-${type}-${name || 'root'}`;
}

// Static fragments take precedence, followed by parameters, and then `*`.
// `*` matches an empty segment, so missing segments appear before `*`, for example, `/` comes before `/*`.
function rankPattern(pattern: string) {
  return pattern
    .split('/')
    .filter(Boolean)
    .map((seg) => (seg === '*' ? 0 : seg.startsWith(':') ? 2 : 3));
}

function comparePattern(a: string, b: string) {
  const [ra, rb] = [rankPattern(a), rankPattern(b)];
  for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
    if (ra[i] !== rb[i]) return (rb[i] ?? 1) - (ra[i] ?? 1);
  }
  return 0;
}

function scanDir(
  pagesDir: string,
  dir: string,
  names: string[],
  layout: LayoutNode,
  tags: Map<string, string>,
  endpoints: EndpointNode[],
) {
  const addTag = (tag: string, file: string) => {
    if (tags.has(tag)) throw new Error(`gemkit: \`${file}\` and \`${tags.get(tag)}\` have the same tag \`${tag}\``);
    tags.set(tag, file);
    return tag;
  };
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    // Files starting with `_` are special files or non-page modules.
    if (/^[._]/.test(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(pagesDir, fullPath);
    if (entry.isDirectory()) {
      // `(name)` is a route group, not part of the path.
      const group = /^\(.+\)$/.test(entry.name);
      const subNames = group ? names : [...names, entry.name];
      const layoutFile = findModule(fullPath, '_layout');
      if (!layoutFile) {
        scanDir(pagesDir, fullPath, subNames, layout, tags, endpoints);
        continue;
      }
      const file = path.join(fullPath, layoutFile);
      const subLayout: LayoutNode = {
        tag: addTag(toTag('layout', relPath), file),
        file,
        params: toParams(subNames),
        ...readServerInfo(file, layout),
        pages: [],
        layouts: [],
      };
      scanDir(pagesDir, fullPath, subNames, subLayout, tags, endpoints);
      const patterns = group
        ? [...subLayout.pages.map(({ pattern }) => pattern), ...subLayout.layouts.flatMap(({ patterns }) => patterns)]
        : [`${toRoute(subNames).pattern}/*`];
      layout.layouts.push({ patterns, layout: subLayout });
    } else if (isModule(entry.name) && !isServerModule(entry.name)) {
      const name = entry.name.replace(MODULE_EXT, '');
      layout.pages.push({
        ...toRoute(name === 'index' ? names : [...names, name]),
        file: fullPath,
        tag: addTag(toTag('page', relPath.replace(MODULE_EXT, '')), fullPath),
        ...readServerInfo(fullPath, layout),
      });
    } else if (isModule(entry.name)) {
      const name = entry.name.replace(MODULE_EXT, '').replace(/\.server$/, '');
      // A matching page module makes this the server module for that page.
      if (findModule(dir, name)) continue;
      endpoints.push({ ...toRoute(name === 'index' ? names : [...names, name]), file: fullPath });
    }
  }
}

// Parameter names do not affect matching; `/blog/:id` and `/blog/:slug` represent the same path.
const normalizePattern = (pattern: string) => pattern.replace(/:[^/]+/g, ':');

/** Page paths must be unique, for example across different route groups; API routes are matched before pages, and when paths conflict, pages can only be accessed via client navigation. */
function checkConflicts(root: LayoutNode, endpoints: EndpointNode[]) {
  const pages = new Map<string, string>();
  const collect = (layout: LayoutNode) => {
    for (const { pattern, file } of layout.pages) {
      const key = normalizePattern(pattern);
      const other = pages.get(key);
      if (other) throw new Error(`gemkit: \`${file}\` and \`${other}\` have the same path \`${pattern}\``);
      pages.set(key, file);
    }
    for (const { layout: sub } of layout.layouts) collect(sub);
  };
  collect(root);
  for (const { pattern, file } of endpoints) {
    const page = pages.get(normalizePattern(pattern));
    if (page) throw new Error(`gemkit: \`${file}\` and \`${page}\` have the same path \`${pattern}\``);
  }
}

export function scanPages(pagesDir: string) {
  const tags = new Map<string, string>();
  const endpoints: EndpointNode[] = [];
  const rootLayout = findModule(pagesDir, '_layout');
  const error = findModule(pagesDir, '_error');
  const rootFile = rootLayout && path.join(pagesDir, rootLayout);
  const root: LayoutNode = {
    tag: rootLayout ? toTag('layout', '') : '',
    file: rootFile,
    params: [],
    ...(rootFile
      ? readServerInfo(rootFile, { ssr: true, localePrefix: true })
      : { ssr: true, localePrefix: true, load: false }),
    pages: [],
    layouts: [],
  };
  scanDir(pagesDir, pagesDir, [], root, tags, endpoints);
  checkConflicts(root, endpoints);
  endpoints.sort((a, b) => comparePattern(a.pattern, b.pattern));
  // Error page data is the error object itself; it has no server module.
  return { root, endpoints, error: error && { file: path.join(pagesDir, error), tag: toTag('page', 'error') } };
}

function writeIfChanged(file: string, content: string) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content) return;
  fs.writeFileSync(file, content);
}

const HEADER = '// Generated by gemkit, do not edit\n';

// Generated JS code, no escaping required. Control statements use `-%>` with no line breaks.
const eta = new Eta({
  views: fileURLToPath(new URL('templates', import.meta.url)),
  autoEscape: false,
  autoTrim: false,
});

const render = (genDir: string, file: string, template: string, data: object) =>
  writeIfChanged(path.join(genDir, file), eta.render(template, data));

const toPosix = (file: string) => file.replaceAll(path.sep, '/');

/** Add `CLIENT_QUERY` when `client` is present, and replace it with an empty module during server build. */
const toImportPath = (genDir: string, file: string, client = false) =>
  JSON.stringify(path.relative(genDir, file).replace(MODULE_EXT, '') + (client ? `?${CLIENT_QUERY}` : ''));

/** Generate routes, returning layout and page components with server-side modules, API routes, whether the root layout has `ssr = false`, and whether any route has `ssr = false`. */
function generateRoutes(genDir: string, srcDir: string) {
  const scanned = scanPages(path.join(srcDir, 'pages'));
  const { root, endpoints, error } = scanned;
  generateTypes(genDir, srcDir, scanned);
  const importPath = (file: string, ssr = true) => toImportPath(genDir, file, !ssr);

  // Client output should not reference `*.server.ts`. Only pass whether a server module exists and its configuration.
  const routeInfo = ({ tag, server, ssr, load }: { tag: string } & ServerInfo) => ({
    tag,
    server: !!server,
    ssr,
    noLoad: !!server && !load,
  });
  const pageRoute = (page: PageNode) => ({
    ...routeInfo(page),
    pattern: page.pattern,
    rest: page.rest,
    path: importPath(page.file, page.ssr),
  });
  // Multiple routes (route groups) in layout share the same template. The layout element is reused during navigation.
  const layouts: object[] = [];
  const layoutRoutes = (patterns: string[], layout: LayoutNode, path?: string) => {
    const name = `layout${layouts.length}`;
    layouts.push({ ...routeInfo(layout), name, path, layout: true });
    return patterns.map((pattern) => ({ name, pattern, layout: true }));
  };

  // Layouts and pages with server modules, used by the server entry point.
  const serverRoutes: { tag: string; server: string }[] = [];
  const addServerRoute = ({ tag, server }: { tag: string; server?: string }) =>
    server && serverRoutes.push({ tag, server });
  const pages: PageNode[] = [];
  const outlets: { tag: string; routes: object[]; error: boolean }[] = [];
  // The root layout is also loaded via routing, enabling it to load data like other layouts.
  if (root.file) {
    // The root layout has no `path`. It uses a statically imported module.
    outlets.push({ tag: '', routes: layoutRoutes(['*'], root, undefined), error: false });
    addServerRoute(root);
  }
  const collect = (layout: LayoutNode) => {
    pages.push(...layout.pages);
    layout.pages.forEach(addServerRoute);
    layout.layouts.forEach(({ layout: sub }) => addServerRoute(sub));
    const routes = [
      ...layout.pages.map(pageRoute),
      ...layout.layouts.flatMap(({ patterns, layout: sub }) =>
        layoutRoutes(patterns, sub, importPath(sub.file!, sub.ssr)),
      ),
    ].sort((a, b) => comparePattern(a.pattern, b.pattern));
    outlets.push({ tag: layout.tag, routes, error: !!error });
    layout.layouts.forEach(({ layout: sub }) => collect(sub));
  };
  collect(root);

  render(genDir, 'links.ts', 'links', { pages });
  render(genDir, 'routes.ts', 'routes', {
    rootLayout: root.file && importPath(root.file, root.ssr),
    layouts,
    // The error page has no server module and is not server-rendered when the root layout disables SSR.
    error: error && { tag: error.tag, path: importPath(error.file, root.ssr), isError: true },
    outlets,
  });
  const hasClientRoutes = (layout: LayoutNode): boolean =>
    !layout.ssr ||
    layout.pages.some(({ ssr }) => !ssr) ||
    layout.layouts.some(({ layout: sub }) => hasClientRoutes(sub));
  return { serverRoutes, endpoints, pages, spa: !root.ssr, clientRoutes: hasClientRoutes(root) };
}

interface ApiNode {
  /** Sequence number of the API route module corresponding to the path */
  module?: number;
  /** Static part: `:name` is a parameter, `*` is a rest parameter */
  children: Map<string, ApiNode>;
  /** Parameter name for a `*` node */
  rest?: string;
}

/** Convert the path tree of API routes into the `apis` type, with properties being the static parts and call signatures being the parameters. */
function toApiType({ module, children }: ApiNode, indent: string): string {
  const inner = `${indent}  `;
  const members = [...children].map(([segment, child]) => {
    const type = toApiType(child, inner);
    if (segment === '*') return `${inner}(...${child.rest}: string[]): ${type};`;
    if (segment.startsWith(':')) return `${inner}(${segment.slice(1)}: string): ${type};`;
    return `${inner}${JSON.stringify(segment)}: ${type};`;
  });
  const types = [];
  if (module !== undefined) types.push(`EndpointMethods<typeof endpoint${module}>`);
  if (members.length) types.push(`{\n${members.join('\n')}\n${indent}}`);
  return types.join(' & ') || '{}';
}

/**
 * Generate `$gemkit/api`, invoke API routes by path, referencing only the type of server-side modules.
 * The static portion of the path is a reserved name (see `RESERVED_API_SEGMENTS`); API routes with such names cannot be accessed via `apis` call, are not present in the type, and return a warning.
 */
function generateApi(genDir: string, allEndpoints: EndpointNode[]) {
  const warnings: string[] = [];
  const endpoints = allEndpoints.filter(({ pattern, file }) => {
    const reserved = pattern.split('/').find((segment) => RESERVED_API_SEGMENTS.has(segment));
    if (reserved === undefined) return true;
    const relFile = toPosix(path.relative(path.dirname(genDir), file));
    warnings.push(
      `gemkit: \`${relFile}\` is not in \`$gemkit/api\`, \`${reserved}\` in its path is reserved, rename it or use \`fetch\``,
    );
    return false;
  });
  const root: ApiNode = { children: new Map() };
  endpoints.forEach(({ pattern, rest }, index) => {
    let node = root;
    for (const segment of pattern.split('/').filter(Boolean)) {
      if (!node.children.has(segment)) node.children.set(segment, { children: new Map(), rest });
      node = node.children.get(segment)!;
    }
    node.module = index;
  });
  render(genDir, 'api.ts', 'api', {
    modules: endpoints.map(({ file }) => toImportPath(genDir, file)),
    type: toApiType(root, ''),
  });
  return warnings;
}

/** Directory containing type files for routes, merged via `rootDirs` and `srcDir` in tsconfig, imported as `./<name>.$types` */
const TYPES_DIR = 'types';

/** Type file for the route module, relative to `srcDir`, both `[slug].ts` and `[slug].server.ts` resolve to `[slug].$types.d.ts` */
const toTypesFile = (srcDir: string, file: string) =>
  path.join(
    path.relative(srcDir, path.dirname(file)),
    `${path
      .basename(file)
      .replace(MODULE_EXT, '')
      .replace(/\.server$/, '')}.$types.d.ts`,
  );

/** Delete files and empty directories not listed in `keep`. */
function removeStale(dir: string, keep: Set<string>) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removeStale(fullPath, keep);
      if (!fs.readdirSync(fullPath).length) fs.rmdirSync(fullPath);
    } else if (!keep.has(fullPath)) {
      fs.rmSync(fullPath);
    }
  }
}

/**
 * Each page, layout, and API route generates `<name>.$types.d.ts`, with parameter types derived from the file path.
 * Page and server modules use `import type { Params, ServerContext } from './<name>.$types'` to import.
 */
function generateTypes(genDir: string, srcDir: string, { root, endpoints }: ReturnType<typeof scanPages>) {
  type Kind = 'layout' | 'page' | 'endpoint';
  // `actions` is the server-side module housing the actionable submissions, ordered from outer to inner by layer hierarchy.
  type Route = { file: string; params: string[]; kind: Kind; pattern?: string; server?: string; actions: string[] };
  const routes: Route[] = [];
  const collect = (layout: LayoutNode, outer: string[]) => {
    const { file, params, server } = layout;
    const actions = server ? [...outer, server] : outer;
    if (file) routes.push({ file, params, kind: 'layout', server, actions });
    for (const page of layout.pages) {
      const { file, params, pattern, server } = page;
      routes.push({ file, params, kind: 'page', pattern, server, actions: server ? [...actions, server] : actions });
    }
    layout.layouts.forEach(({ layout: sub }) => collect(sub, actions));
  };
  collect(root, []);
  for (const { file, params, pattern } of endpoints) {
    routes.push({ file, params, kind: 'endpoint', pattern, actions: [] });
  }

  // Type files and source code are merged into a single directory, so server modules use paths relative to the source code.
  const importPath = (from: string, to: string) => {
    const relPath = toPosix(path.relative(path.dirname(from), to).replace(MODULE_EXT, ''));
    return JSON.stringify(relPath.startsWith('.') ? relPath : `./${relPath}`);
  };
  const typesDir = path.join(genDir, TYPES_DIR);
  const written = new Set<string>();
  for (const { file, server, actions, ...data } of routes) {
    const typesFile = path.join(TYPES_DIR, toTypesFile(srcDir, file));
    fs.mkdirSync(path.dirname(path.join(genDir, typesFile)), { recursive: true });
    render(genDir, typesFile, 'types', {
      ...data,
      server: server && importPath(file, server),
      actions: actions.map((to) => importPath(file, to)),
    });
    written.add(path.join(genDir, typesFile));
  }
  removeStale(typesDir, written);
}

function generateI18n(genDir: string, localesDir: string, config: GemkitConfig, pages: PageNode[]) {
  const { localeFile } = config;
  const file = (lang: string) => path.join(localesDir, localeFile ? path.join(lang, localeFile) : `${lang}.json`);
  const languages = fs.existsSync(localesDir)
    ? fs
        .readdirSync(localesDir)
        .filter((entry) => (localeFile ? fs.existsSync(file(entry)) : entry.endsWith('.json')))
        .map((entry) => (localeFile ? entry : entry.replace(/\.json$/, '')))
        .sort()
    : [];
  const defaultLanguage = config.defaultLanguage || (languages.includes('en') ? 'en' : languages[0]);
  if (languages.length && !languages.includes(defaultLanguage))
    throw new Error(`gemkit: not found \`${path.relative(path.dirname(genDir), file(defaultLanguage))}\``);
  render(genDir, 'i18n.ts', 'i18n', {
    languages: languages.map((lang) => ({
      lang,
      path: JSON.stringify(path.relative(genDir, file(lang))),
    })),
    defaultLanguage,
    prefixDefaultLanguage: !!config.prefixDefaultLanguage,
    patterns: pages.some((page) => !page.localePrefix)
      ? pages
          .sort((a, b) => comparePattern(a.pattern, b.pattern))
          .map(({ pattern, localePrefix }) => [pattern, localePrefix])
      : undefined,
  });
}

// unplugin-gem's `?preload`: images receive preloaded URL, other resources receive content
// When multiple wildcard modules match, TS selects the one declared first, so the image must come before `*?preload`.
const preloadDts = `${['svg', 'gif', 'jpg', 'jpeg', 'tif', 'tiff', 'png', 'apng', 'webp', 'avif', 'bmp']
  .map((ext) => `declare module '*.${ext}?preload' {\n  const url: string;\n  export default url;\n}\n`)
  .join('')}declare module '*?preload' {\n  const data: ArrayBuffer;\n  export default data;\n}\n`;

function generateEntries(
  genDir: string,
  srcDir: string,
  config: GemkitConfig,
  { serverRoutes, endpoints, spa }: ReturnType<typeof generateRoutes>,
) {
  const importPath = (file: string) => toImportPath(genDir, file);
  const findApp = (name: string) => {
    const file = findModule(srcDir, name);
    return file && importPath(path.join(srcDir, file));
  };
  const titleOptions = { title: config.title, titleTemplate: config.titleTemplate };
  const app = findApp('app');
  render(genDir, 'client.ts', 'client', { app, appClient: findApp('app.client'), titleOptions });
  // Write `writeClientBuild` after client build. Not used in development.
  writeIfChanged(path.join(genDir, CLIENT_BUILD_FILE), '{}\n');
  render(genDir, 'server.ts', 'server', {
    // The entire application is not server-rendered; `src/app.ts` is executed only on the client side.
    app: !spa && app,
    titleOptions,
    site: config.site,
    nativeStreaming: config.nativeStreaming,
    appServer: findApp('app.server'),
    serverModules: serverRoutes.map(({ tag, server }) => ({ tag, path: importPath(server) })),
    endpoints: endpoints.map(({ pattern, rest, file }) => ({ pattern, rest, path: importPath(file) })),
  });
  writeIfChanged(
    path.join(genDir, 'tsconfig.json'),
    // Include declaration files via the `files` package, without relying on project's `include` (directories starting with '.' are not matched by wildcards)
    // `auto-import.d.ts` is generated by unplugin-gem;
    // When `files` is present, `include` defaults to empty, so set it to the project root directory to be consistent with TypeScript's default value when `files` is absent.
    `${JSON.stringify(
      {
        compilerOptions: {
          paths: {
            ...Object.fromEntries(PUBLIC_MODULES.map((name) => [`$gemkit/${name}`, [`./${name}.ts`]])),
            [`${SRC_ALIAS}/*`]: [`${toPosix(path.relative(genDir, srcDir))}/*`],
          },
          // Route type files and source code are combined into a single directory: import `./[slug].$types` from `types/pages/[slug].$types.d.ts`
          rootDirs: [toPosix(path.relative(genDir, srcDir)), `./${TYPES_DIR}`],
        },
        files: ['./env.d.ts', './auto-import.d.ts'],
        include: ['../**/*'],
      },
      null,
      2,
    )}\n`,
  );
  // Type declarations for CSS and other resource modules that are not referenced by the project.
  // The elements registered by gemkit at runtime (e.g., `<gem-link>`) are also imported here, enabling the editor to recognize these elements in templates.
  writeIfChanged(
    path.join(genDir, 'env.d.ts'),
    `${HEADER}/// <reference types="@rsbuild/core/types" />\n/// <reference types="@mantou/gem/elements/link" />\n\n${preloadDts}`,
  );
}

/**
 * Client-built information, server-side import: `version` is the hash from client build, used by the client to identify content after redeployment.
 * `routeChunks` are the chunk files corresponding to layout and page tag names, preloaded during page rendering.
 */
export function writeClientBuild(rootPath: string, build: { version: string; routeChunks: Record<string, string[]> }) {
  writeIfChanged(path.join(rootPath, '.gemkit', CLIENT_BUILD_FILE), `${JSON.stringify(build, null, 2)}\n`);
}

/**
 * Function entry point for the deployment platform, serving as the server-side `handler` entry.
 * The output is CommonJS with named exports, recognizable by both Node.js ESM and bundlers.
 */
export function generateHandler(rootPath: string, runtime: string) {
  const genDir = path.join(rootPath, '.gemkit');
  render(genDir, 'handler.ts', 'handler.eta', { runtime: JSON.stringify(runtime) });
  return path.join(genDir, 'handler.ts');
}

export const getSrcDir = (rootPath: string, config: GemkitConfig) => path.resolve(rootPath, config.srcDir ?? 'src');

/**
 * Generate routes, i18n, and entry files to the `.gemkit` directory, return true if the root layout's `ssr = false` (single-page application).
 * Are there client-rendered routes, and are there warnings to be emitted?
 */
export function generate(rootPath: string, config: GemkitConfig) {
  const srcDir = getSrcDir(rootPath, config);
  const genDir = path.join(rootPath, '.gemkit');
  fs.mkdirSync(genDir, { recursive: true });
  // Exclude generated files from version control without requiring changes to the project .gitignore.
  writeIfChanged(path.join(genDir, '.gitignore'), '*\n');
  // The generated entry relies on side-effect imports; prevent the host package's `sideEffects` configuration from tree-shaking them.
  writeIfChanged(path.join(genDir, 'package.json'), '{ "type": "module", "sideEffects": true }\n');
  const routes = generateRoutes(genDir, srcDir);
  generateI18n(genDir, path.join(srcDir, 'locales'), config, routes.pages);
  generateEntries(genDir, srcDir, config, routes);
  const warnings = generateApi(genDir, routes.endpoints);
  return { spa: routes.spa, clientRoutes: routes.clientRoutes, warnings };
}
