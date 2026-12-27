import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Eta } from 'eta';

import { RESERVED_API_SEGMENTS } from '../constants';
import type { TitleOptions } from '../title';

export interface GemkitConfig extends TitleOptions {
  /**
   * 页面、语言文件等源码的目录，相对于项目根目录，可以是其他包中的目录，例如由框架提供页面
   * @default 'src'
   */
  srcDir?: string;
  /** 默认语言，默认没有路径前缀，默认为 `en` 或者 `locales` 中的第一个语言 */
  defaultLanguage?: string;
  /** 按语言分目录时的主语言包文件名，例如 basic.json */
  localeFile?: string;
  /** 默认语言也使用路径前缀，例如 `/en/about`，没有前缀的路径跳转到默认语言 */
  prefixDefaultLanguage?: boolean;
  /**
   * 网站的完整地址，例如 `https://example.com`，配置后服务端自动输出 `<link rel="canonical">`、
   * 多语言 `<link rel="alternate" hreflang>`，并在预渲染后自动生成 `sitemap.xml`
   */
  site?: string;
}

/**
 * 可以通过 `$gemkit/*` 导入的生成模块，其他生成文件是入口或内部模块，导入会产生副作用
 */
const PUBLIC_MODULES = ['i18n', 'api', 'links'];

/** `$gemkit/*` 到生成文件的映射，供 alias 和 tsconfig `paths` 使用 */
export const getPublicModules = (genDir: string) =>
  Object.fromEntries(PUBLIC_MODULES.map((name) => [`$gemkit/${name}`, path.join(genDir, `${name}.ts`)]));

/** `<srcDir>` 的别名，元素自动导入等需要使用模块路径而不是文件路径 */
export const SRC_ALIAS = 'src';

/** 导入 `ssr = false` 的页面和 layout 模块时添加的查询参数，服务端构建时替换成空模块 */
export const CLIENT_QUERY = 'gemkit-client';

const CLIENT_BUILD_FILE = 'client-build.json';

/** 页面和 layout 的服务端模块 */
interface ServerInfo {
  /** 同名的 `*.server.ts` */
  server?: string;
  /** 服务端是否渲染，上层 layout 为 `false` 时也为 `false` */
  ssr: boolean;
  localePrefix: boolean;
  /** `*.server.ts` 可能导出了 `load` */
  load: boolean;
}

interface PageNode extends ServerInfo {
  pattern: string;
  /** `[...rest]` 的参数名 */
  rest?: string;
  /** 路由参数名，包括 `[...rest]` 的 */
  params: string[];
  file: string;
  tag: string;
}

/** 没有同名页面模块的 `*.server.ts`，处理 HTTP 请求 */
interface EndpointNode {
  pattern: string;
  /** `[...rest]` 的参数名 */
  rest?: string;
  /** 路由参数名，包括 `[...rest]` 的 */
  params: string[];
  file: string;
}

interface LayoutNode extends ServerInfo {
  tag: string;
  file?: string;
  /** 路由参数名，不包括子路由的部分 */
  params: string[];
  pages: PageNode[];
  /** 子 layout 和它匹配的路径，路由分组的 layout 匹配其中的页面和子 layout 的路径 */
  layouts: { patterns: string[]; layout: LayoutNode }[];
}

const MODULE_EXT = /\.[cm]?[jt]s$/;

const isModule = (name: string) => MODULE_EXT.test(name) && !/\.d\.[cm]?ts$|\.(test|spec)\./.test(name);

const isServerModule = (name: string) => /\.server\.[cm]?[jt]s$/.test(name);

const findModule = (dir: string, name: string) =>
  fs.readdirSync(dir).find((file) => isModule(file) && file.replace(MODULE_EXT, '') === name);

// 构建时就要确定，所以只能是字面量
const NO_LOCALE_PREFIX = /^export\s+const\s+localePrefix\s*=\s*false\b/m;
const SSR_FALSE = /^export\s+const\s+ssr\s*=\s*false\b/m;

// 不能确定时（例如 `export *`）认为导出了 `load`
const LOAD_EXPORT =
  /^export\s+(?:(?:const|let|var)\s+load\b|(?:async\s+)?function\s*\*?\s*load\b|\*)|^export\s*\{[^}]*\bload\b/m;

/** 页面或 layout 同名的 `*.server.ts` 和其中的配置，继承上层 layout 的配置 */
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

/** 文件和目录名中的参数名，`[id]` 和 `[...rest]` */
const toParams = (names: string[]) => names.flatMap((name) => /^\[(?:\.\.\.)?(.+)\]$/.exec(name)?.[1] ?? []);

/** 文件和目录名组成的路由，`rest` 是 `[...rest]` 的参数名，匹配时 `*` 的参数名是 `0` */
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

// 静态片段优先，其次是参数，最后是 `*`
// `*` 能匹配空片段，所以缺少的片段排在 `*` 之前，例如 `/` 先于 `/*`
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
    // `_` 开头的是特殊文件或者非页面模块
    if (/^[._]/.test(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(pagesDir, fullPath);
    if (entry.isDirectory()) {
      // `(name)` 是路由分组，不是路径的一部分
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
      // 有同名页面模块时是页面的服务端模块
      if (findModule(dir, name)) continue;
      endpoints.push({ ...toRoute(name === 'index' ? names : [...names, name]), file: fullPath });
    }
  }
}

// 参数名不影响匹配，`/blog/:id` 和 `/blog/:slug` 是同一个路径
const normalizePattern = (pattern: string) => pattern.replace(/:[^/]+/g, ':');

/** 页面的路径不能相同，例如不同路由分组中的页面；API 路由先于页面匹配，路径相同时页面只能通过客户端导航访问 */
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
  // 错误页面的数据是错误，没有服务端模块
  return { root, endpoints, error: error && { file: path.join(pagesDir, error), tag: toTag('page', 'error') } };
}

function writeIfChanged(file: string, content: string) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content) return;
  fs.writeFileSync(file, content);
}

const HEADER = '// Generated by gemkit, do not edit\n';

// 生成的是 JS 代码，不需要转义；控制语句使用 `-%>` 去掉换行
const eta = new Eta({
  views: fileURLToPath(new URL('templates', import.meta.url)),
  autoEscape: false,
  autoTrim: false,
});

const render = (genDir: string, file: string, template: string, data: object) =>
  writeIfChanged(path.join(genDir, file), eta.render(template, data));

const toPosix = (file: string) => file.replaceAll(path.sep, '/');

/** `client` 时添加 `CLIENT_QUERY`，服务端构建时替换成空模块 */
const toImportPath = (genDir: string, file: string, client = false) =>
  JSON.stringify(path.relative(genDir, file).replace(MODULE_EXT, '') + (client ? `?${CLIENT_QUERY}` : ''));

/** 生成路由，返回有服务端模块的 layout 和页面、API 路由，根 layout 是否 `ssr = false`，以及是否有 `ssr = false` 的路由 */
function generateRoutes(genDir: string, srcDir: string) {
  const scanned = scanPages(path.join(srcDir, 'pages'));
  const { root, endpoints, error } = scanned;
  generateTypes(genDir, srcDir, scanned);
  const importPath = (file: string, ssr = true) => toImportPath(genDir, file, !ssr);

  // 客户端产物不能引用 `*.server.ts`，只传递是否有服务端模块和其中的配置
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
  // layout 的多个路由（路由分组）使用同一个模板，切换时复用 layout 元素
  const layouts: object[] = [];
  const layoutRoutes = (patterns: string[], layout: LayoutNode, path?: string) => {
    const name = `layout${layouts.length}`;
    layouts.push({ ...routeInfo(layout), name, path, layout: true });
    return patterns.map((pattern) => ({ name, pattern, layout: true }));
  };

  // 有服务端模块的 layout 和页面，服务端入口使用
  const serverRoutes: { tag: string; server: string }[] = [];
  const addServerRoute = ({ tag, server }: { tag: string; server?: string }) =>
    server && serverRoutes.push({ tag, server });
  const pages: PageNode[] = [];
  const outlets: { tag: string; routes: object[]; error: boolean }[] = [];
  // 根 layout 也通过路由加载，这样可以和其他 layout 一样加载数据
  if (root.file) {
    // 根 layout 没有 `path`，使用静态导入的模块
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
    // 错误页面没有服务端模块，根 layout 不在服务端渲染时它也不会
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
  /** 路径对应的 API 路由模块的序号 */
  module?: number;
  /** 静态部分，`:name` 是参数，`*` 是剩余参数 */
  children: Map<string, ApiNode>;
  /** `*` 节点的参数名 */
  rest?: string;
}

/** API 路由的路径树转换成 `apis` 的类型，属性是静态部分，调用签名是参数 */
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
 * 生成 `$gemkit/api`，按路径调用 API 路由，只引用服务端模块的类型；
 * 路径的静态部分是保留名称（见 `RESERVED_API_SEGMENTS`）的 API 路由不能通过 `apis` 调用，不在类型中，返回警告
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

/** 路由的类型文件所在的目录，通过 tsconfig 的 `rootDirs` 和 `srcDir` 合并，`./<name>.$types` 导入 */
const TYPES_DIR = 'types';

/** 路由模块对应的类型文件，相对于 `srcDir`，`[slug].ts` 和 `[slug].server.ts` 都是 `[slug].$types.d.ts` */
const toTypesFile = (srcDir: string, file: string) =>
  path.join(
    path.relative(srcDir, path.dirname(file)),
    `${path
      .basename(file)
      .replace(MODULE_EXT, '')
      .replace(/\.server$/, '')}.$types.d.ts`,
  );

/** 删除目录中不在 `keep` 中的文件和空目录 */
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
 * 每个页面、layout 和 API 路由生成 `<name>.$types.d.ts`，参数类型来自文件路径，
 * 页面模块和服务端模块使用 `import type { Params, ServerContext } from './<name>.$types'` 导入
 */
function generateTypes(genDir: string, srcDir: string, { root, endpoints }: ReturnType<typeof scanPages>) {
  type Kind = 'layout' | 'page' | 'endpoint';
  // `actions` 是可以提交到的 actions 所在的服务端模块，上层 layout、自己，从外到内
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

  // 类型文件和源码合并成一个目录，所以服务端模块使用相对于源码的路径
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

// unplugin-gem 的 `?preload`：图片得到已加载的 URL，其他资源得到内容
// 多个通配模块匹配时 TS 取先声明的，所以图片要在 `*?preload` 之前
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
  // 客户端构建完成后写入（`writeClientBuild`），开发时不使用
  writeIfChanged(path.join(genDir, CLIENT_BUILD_FILE), '{}\n');
  render(genDir, 'server.ts', 'server', {
    // 整个应用都不在服务端渲染时 `src/app.ts` 也只在客户端执行
    app: !spa && app,
    titleOptions,
    site: config.site,
    appServer: findApp('app.server'),
    serverModules: serverRoutes.map(({ tag, server }) => ({ tag, path: importPath(server) })),
    endpoints: endpoints.map(({ pattern, rest, file }) => ({ pattern, rest, path: importPath(file) })),
  });
  writeIfChanged(
    path.join(genDir, 'tsconfig.json'),
    // 通过 `files` 包含声明文件，不依赖项目的 `include`（`.` 开头的目录不会被通配符匹配）
    // `auto-import.d.ts` 由 unplugin-gem 生成；
    // 有 `files` 时 `include` 默认为空，所以设置成项目根目录，和没有 `files` 时 TypeScript 的默认值一致
    `${JSON.stringify(
      {
        compilerOptions: {
          paths: {
            ...Object.fromEntries(PUBLIC_MODULES.map((name) => [`$gemkit/${name}`, [`./${name}.ts`]])),
            [`${SRC_ALIAS}/*`]: [`${toPosix(path.relative(genDir, srcDir))}/*`],
          },
          // 路由的类型文件和源码合并成一个目录，`./[slug].$types` 导入 `types/pages/[slug].$types.d.ts`
          rootDirs: [toPosix(path.relative(genDir, srcDir)), `./${TYPES_DIR}`],
        },
        files: ['./env.d.ts', './auto-import.d.ts'],
        include: ['../**/*'],
      },
      null,
      2,
    )}\n`,
  );
  // CSS 等资源模块的类型声明，项目不需要自己引用；
  // gemkit 在运行时注册的元素（`<gem-link>` 等）也在这里引入，让编辑器识别模板中的这些元素
  writeIfChanged(
    path.join(genDir, 'env.d.ts'),
    `${HEADER}/// <reference types="@rsbuild/core/types" />\n/// <reference types="@mantou/gem/elements/link" />\n\n${preloadDts}`,
  );
}

/**
 * 客户端构建的信息，服务端构建导入：`version` 是客户端构建的 hash，客户端用来识别重新部署后的内容，
 * `routeChunks` 是 layout 和页面的标签名对应的 chunk 文件，渲染页面时预加载
 */
export function writeClientBuild(rootPath: string, build: { version: string; routeChunks: Record<string, string[]> }) {
  writeIfChanged(path.join(rootPath, '.gemkit', CLIENT_BUILD_FILE), `${JSON.stringify(build, null, 2)}\n`);
}

/**
 * 部署平台的函数入口，服务端构建的 `handler` 入口；
 * 产物是 CommonJS，使用命名导出，Node.js 的 ESM 和打包工具都能识别
 */
export function generateHandler(rootPath: string, runtime: string) {
  const genDir = path.join(rootPath, '.gemkit');
  render(genDir, 'handler.ts', 'handler.eta', { runtime: JSON.stringify(runtime) });
  return path.join(genDir, 'handler.ts');
}

export const getSrcDir = (rootPath: string, config: GemkitConfig) => path.resolve(rootPath, config.srcDir ?? 'src');

/**
 * 生成路由、i18n 和入口文件到 `.gemkit` 目录，返回根 layout 是否 `ssr = false`（单页应用）、
 * 是否有客户端渲染的路由，以及需要输出的警告
 */
export function generate(rootPath: string, config: GemkitConfig) {
  const srcDir = getSrcDir(rootPath, config);
  const genDir = path.join(rootPath, '.gemkit');
  fs.mkdirSync(genDir, { recursive: true });
  // 生成的内容不需要提交，项目不用自己配置 `.gitignore`
  writeIfChanged(path.join(genDir, '.gitignore'), '*\n');
  // 生成的入口依赖副作用导入，避免宿主包的 sideEffects 配置将它们 tree-shake
  writeIfChanged(path.join(genDir, 'package.json'), '{ "type": "module", "sideEffects": true }\n');
  const routes = generateRoutes(genDir, srcDir);
  generateI18n(genDir, path.join(srcDir, 'locales'), config, routes.pages);
  generateEntries(genDir, srcDir, config, routes);
  const warnings = generateApi(genDir, routes.endpoints);
  return { spa: routes.spa, clientRoutes: routes.clientRoutes, warnings };
}
