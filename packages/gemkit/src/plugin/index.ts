import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getRequestListener } from '@hono/node-server';
import { createRsbuild, loadConfig, logger, type RsbuildPlugin, type Rspack } from '@rsbuild/core';
import { generateAutoImportDts, type UnpluginGemOptions } from 'unplugin-gem';
import unpluginGem from 'unplugin-gem/rspack';

import { cloudflare } from '../adapters/cloudflare';
import { netlify } from '../adapters/netlify';
import { vercel } from '../adapters/vercel';
import { ELEMENT_PATH } from '../constants';
import { type Handler, isActionRequest, isDataRequest, prerenderPage } from '../handler';
import {
  createRequestHandler,
  getDistPaths,
  loadHandler,
  loadRenderer,
  nodePlatform,
  precompress,
  writeFiles,
} from '../node';
import type { Renderer } from '../server';
import { formatSitemap } from '../sitemap';
import type { GemkitAdapter } from './adapter';
import {
  CLIENT_QUERY,
  type GemkitConfig,
  generate,
  generateHandler,
  getPublicModules,
  getSrcDir,
  SRC_ALIAS,
  writeClientBuild,
} from './codegen';

export { cloudflare } from '../adapters/cloudflare';
export { netlify } from '../adapters/netlify';
export { vercel } from '../adapters/vercel';
export type { AdapterContext, GemkitAdapter } from './adapter';
export type { GemkitConfig } from './codegen';

export interface SitemapOptions {
  /** 排除不需要写入 `sitemap.xml` 的路径 */
  exclude?: (pathname: string) => boolean;
}

export interface GemkitOptions extends GemkitConfig {
  /**
   * 构建后预渲染所有静态路由和 `paths` 指定的动态路由
   * @default true
   */
  prerender?: boolean;
  /**
   * 配置了 `site` 且存在预渲染页面时自动生成 `sitemap.xml`，项目自定义了 `sitemap.xml.server.ts` 时不覆盖
   * @default true
   */
  sitemap?: boolean | SitemapOptions;
  /**
   * 部署平台，构建时输出平台需要的文件，默认根据平台的环境变量或者 Wrangler 配置识别，
   * 没有识别出来或者为 `false` 时使用 Node.js（`gemkit start` 或者静态托管）
   */
  adapter?: GemkitAdapter | false;
  /**
   * 传递给 `unplugin-gem` 的选项，默认开启除 `resolvePath` 外的所有功能；
   * `autoImport` 和 Gemkit 的默认值合并，键是包名或者别名，不是文件路径，`src` 是 `<srcDir>` 的别名，
   * 默认 `<app-foo>` 自动导入 `src/elements/foo`，设置 `elements.src` 会替换它
   * @example
   * ```ts
   * {
   *   autoImport: {
   *     members: { 'src/utils': ['format'] },
   *     elements: { src: { 'app-*': '/components/*' }, 'my-ui': { 'my-*': '/elements/*' } },
   *   },
   * }
   * ```
   */
  gem?: UnpluginGemOptions;
}

const packageDir = fileURLToPath(new URL('..', import.meta.url));

const PRERENDER_CONCURRENCY = 8;

const WRANGLER_FILES = ['wrangler.json', 'wrangler.jsonc', 'wrangler.toml'];

/** 动态导入的 layout 和页面的 chunk 以标签名命名，返回标签名对应的 JS 和 CSS 文件，包括拆分出的公共 chunk */
function getRouteChunks(stats: Rspack.Stats) {
  const {
    namedChunkGroups = {},
    entrypoints = {},
    publicPath = '/',
  } = stats.toJson({
    all: false,
    chunkGroups: true,
    entrypoints: true,
    publicPath: true,
  });
  return Object.fromEntries(
    Object.entries(namedChunkGroups)
      .filter(([name]) => !(name in entrypoints))
      .map(([name, { assets = [] }]) => [
        name,
        assets.flatMap((asset) => (/\.(js|css)$/.test(asset.name) ? [publicPath + asset.name] : [])),
      ]),
  );
}

// Wrangler 配置的 Worker 入口是 Gemkit 的产物，项目中可能有其他用途的 Worker
const isGemkitWorker = (file: string) =>
  fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('dist/cloudflare/index.js');

/** 根据平台构建时设置的环境变量或者 Wrangler 配置识别平台，没有识别出来时使用 Node.js */
function detectAdapter(rootPath: string): GemkitAdapter | undefined {
  if (process.env.VERCEL) return vercel();
  if (process.env.NETLIFY) return netlify();
  if (process.env.WORKERS_CI || WRANGLER_FILES.some((file) => isGemkitWorker(path.join(rootPath, file)))) {
    return cloudflare();
  }
}

const AUTO_IMPORT_MEMBERS = {
  '@mantou/gemkit': [
    'agentTool',
    'page',
    'layout',
    'server',
    'lazy',
    'client',
    'error',
    'notFound',
    'redirect',
    'fail',
    'submitAction',
    'formActions',
    'invalidate',
    'routeStore',
    'navigationStore',
    'actionStore',
    'endpoint',
    'action',
    'revalidatePath',
    'getRequestEvent',
    'htmlTemplate',
  ],
  '$gemkit/i18n': ['i18n'],
  '$gemkit/api': ['apis'],
};

// 只处理页面、页面数据、表单提交和 API 路由请求，其他请求交给 Rsbuild
const ssrMiddleware =
  (getHandler: () => Promise<Handler>) =>
  async (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => {
    const { pathname, search } = new URL(req.url!, 'http://localhost');
    const isPage = req.headers.accept?.includes('text/html') && !path.extname(pathname);
    const isPost = req.method === 'POST' && (pathname === ELEMENT_PATH || isActionRequest(req.method, search));
    const isSSR = isPost || (req.method === 'GET' && (isPage || isDataRequest(pathname)));
    try {
      const handler = await getHandler();
      if (!isSSR && !handler.isEndpoint(pathname)) return next();
      // 转换成 `Request` 和 `Response`，不替换全局的 `Request` 和 `Response`
      const listener = getRequestListener((request) => handler(request, nodePlatform), {
        overrideGlobalObjects: false,
        errorHandler: next,
      });
      await listener(req, res);
    } catch (err) {
      next(err);
    }
  };

/**
 * 静态托管使用的 404 页面，layout 不能预渲染时不输出；
 * 单页应用（根 layout `ssr = false`）的内容和路径无关，同时输出成 `200.html`，作为所有路径的后备页面；
 * 其他有 `ssr = false` 的路由的应用输出外壳页面作为 `200.html`，所有路由都由客户端渲染，
 * 用于没有预渲染的路径，例如只在客户端渲染的动态路径
 */
async function writeFallbackPages(distDir: string, spa: boolean, clientRoutes: boolean) {
  const { webDir } = getDistPaths(distDir);
  const { renderer, template: html } = await loadRenderer(distDir);
  const response = await renderer.prerenderDocument(html, renderer.notFoundPath);
  if (response?.status !== 404) return;
  const content = await response.text();
  fs.writeFileSync(path.join(webDir, '404.html'), content);
  if (spa) {
    fs.writeFileSync(path.join(webDir, '200.html'), content);
  } else if (clientRoutes) {
    const shell = await renderer.prerenderDocument(html, renderer.notFoundPath, { shell: true });
    if (shell) fs.writeFileSync(path.join(webDir, '200.html'), await shell.text());
  }
}

const NOINDEX_META = /<meta\s+[^>]*name="robots"[^>]*content="[^"]*\bnoindex\b/i;

/** 预渲染所有静态路由和 `paths` 指定的动态路由，返回状态为 200、非跳转且允许索引的路径 */
async function prerenderPages(distDir: string) {
  const { webDir, cacheDir } = getDistPaths(distDir);
  const { renderer, template: html } = await loadRenderer(distDir);
  const paths = await renderer.getPaths();
  const indexedPaths: string[] = [];
  // 每个请求的状态是独立的，可以并行渲染
  await Promise.all(
    Array.from({ length: PRERENDER_CONCURRENCY }, async () => {
      for (let pathname = paths.shift(); pathname !== undefined; pathname = paths.shift()) {
        const result = await prerenderPage(renderer, html, pathname);
        if (!result) continue;
        // 使用 ISR 的页面写到缓存中，`gemkit start` 按 `revalidate` 重新渲染
        const isr = (await renderer.getRevalidate(pathname)) !== undefined;
        await writeFiles(isr ? cacheDir : webDir, result.files);
        const pageHtml = result.files.get(path.posix.join(pathname, 'index.html')) || '';
        if (result.status === 200 && !result.redirect && !NOINDEX_META.test(pageHtml)) {
          indexedPaths.push(pathname);
        }
      }
    }),
  );
  return { indexedPaths, hasSitemapEndpoint: !!renderer.matchEndpoint('/sitemap.xml') };
}

export function pluginGemkit(options: GemkitOptions = {}): RsbuildPlugin {
  const { prerender = true, sitemap: sitemapOption = true, adapter: adapterOption, gem, ...config } = options;
  const { autoImport, ...gemOptions } = gem ?? {};
  const userAutoImport = typeof autoImport === 'object' ? autoImport : {};
  return {
    name: 'gemkit',
    async setup(api) {
      const { rootPath } = api.context;
      const srcDir = getSrcDir(rootPath, config);
      const genDir = path.join(rootPath, '.gemkit');
      const distDir = path.join(rootPath, 'dist');
      const isDev = api.context.action === 'dev';
      // 开发时总是使用 Node.js
      const adapter = isDev || adapterOption === false ? undefined : adapterOption || detectAdapter(rootPath);

      // 创建 `.gemkit` 目录，`generateHandler` 写入其中
      // 生成的警告（例如 API 路由不能通过 `$gemkit/api` 调用），开发时只在内容改变后再输出
      let lastWarnings = '';
      const logWarnings = (warnings: string[]) => {
        if (warnings.join('\n') === lastWarnings) return;
        lastWarnings = warnings.join('\n');
        warnings.forEach((warning) => logger.warn(warning));
      };
      const { spa, clientRoutes, warnings } = generate(rootPath, config);
      logWarnings(warnings);
      const handlerEntry = adapter && generateHandler(rootPath, adapter.runtime);

      // 页面和语言文件增删时重新生成
      if (isDev) {
        const watcher = fs.watch(srcDir, { recursive: true }, (_, filename) => {
          if (!filename || !/^(pages|locales)[/\\]|^app\./.test(filename)) return;
          // 编辑中的错误（例如标签名重复、改名时目录短暂不存在）不应该让开发服务器退出
          try {
            logWarnings(generate(rootPath, config).warnings);
          } catch (err) {
            logger.error(err);
          }
        });
        api.onCloseDevServer(() => watcher.close());
      }

      // 客户端构建完成后写入版本和路由的 chunk，服务端构建依赖客户端构建，之后才开始
      const clientBuildPlugin: Rspack.RspackPluginInstance = {
        apply: (compiler) => {
          compiler.hooks.done.tap('gemkit', (stats) =>
            writeClientBuild(rootPath, { version: stats.hash!, routeChunks: getRouteChunks(stats) }),
          );
        },
      };

      const autoImport: UnpluginGemOptions['autoImport'] = {
        extends: 'gem',
        ...userAutoImport,
        members: { ...AUTO_IMPORT_MEMBERS, ...userAutoImport.members },
        elements: { [SRC_ALIAS]: { 'app-*': '/elements/*' }, ...userAutoImport.elements },
      };
      // 构建前生成 dts，`gemkit sync` 也只执行到这里；
      // swc 插件在 WASI 中只能访问 cwd，需要相对路径；文件存在时不会重新生成，先删除以应用最新配置
      const dtsFile = path.join(genDir, 'auto-import.d.ts');
      fs.rmSync(dtsFile, { force: true });
      await generateAutoImportDts({ autoImport, autoImportDts: path.relative(process.cwd(), dtsFile) });

      const gemPlugin = () =>
        unpluginGem({
          include: [srcDir, genDir, path.join(packageDir, 'src')],
          autoImport,
          styleMinify: true,
          htmlMinify: true,
          selectorCompatible: true,
          preload: true,
          ssr: true,
          agentTool: true,
          ...gemOptions,
          hmr: gemOptions.hmr ?? isDev,
        });

      // `*.server.ts` 只能在服务端使用，避免服务端代码泄露到客户端
      api.transform({ test: /\.server\.[cm]?[jt]s$/, environments: ['web'] }, ({ resourcePath }) => {
        throw new Error(`gemkit: \`${path.relative(rootPath, resourcePath)}\` can only be imported on the server`);
      });

      // `ssr = false` 的页面和 layout 不在服务端执行，和 `@client()` 一样替换成空模块，元素类只用来读取选项
      api.transform(
        { test: /\.[cm]?[jt]s$/, resourceQuery: new RegExp(`[?&]${CLIENT_QUERY}\\b`), environments: ['node'] },
        () => 'export default class {}\n',
      );

      api.modifyRsbuildConfig((userConfig, { mergeRsbuildConfig }) => {
        const userTemplate = path.join(srcDir, 'index.html');
        return mergeRsbuildConfig(userConfig, {
          source: {
            // 没有预渲染时不会输出 `__elements.json`，客户端直接请求服务端渲染元素
            define: { 'process.env.GEMKIT_PRERENDER': JSON.stringify(String(prerender && !isDev)) },
          },
          html: {
            template: fs.existsSync(userTemplate) ? userTemplate : path.join(packageDir, 'template.html'),
            title: config.title,
          },
          resolve: {
            alias: { ...getPublicModules(genDir), [SRC_ALIAS]: srcDir },
          },
          environments: {
            web: {
              source: { entry: { index: path.join(genDir, 'client.ts') } },
              output: { target: 'web', distPath: { root: 'dist/web' } },
              tools: { rspack: { plugins: [gemPlugin(), ...(isDev ? [] : [clientBuildPlugin])] } },
            },
            node: {
              source: {
                entry: {
                  index: path.join(genDir, 'server.ts'),
                  // 静态的命名导出，Node.js 的 ESM 可以识别，平台不打包函数时也能导入
                  ...(handlerEntry && { handler: { import: handlerEntry, library: { type: 'commonjs-static' } } }),
                },
              },
              output: {
                target: 'node',
                // Rsbuild 在开发时运行 ESM 产物需要 `--experimental-vm-modules`
                module: false,
                distPath: { root: 'dist/server' },
              },
              dev: { hmr: false, lazyCompilation: false },
              // 平台打包函数时不能处理加载 chunk 的动态 `require`，每个入口输出成一个文件
              ...(handlerEntry && { splitChunks: false }),
              tools: {
                rspack: {
                  plugins: [gemPlugin()],
                  output: { asyncChunks: !handlerEntry },
                  // 导入客户端构建写入的版本和路由 chunk，开发时不需要
                  ...(!isDev && { dependencies: ['web'] }),
                },
              },
            },
          },
          server: {
            setup: (ctx) => {
              if (ctx.action === 'dev') {
                const { environments } = ctx.server;
                ctx.server.middlewares.use(
                  ssrMiddleware(async () => {
                    const { default: renderer } = await environments.node.loadBundle<{ default: Renderer }>('index');
                    const template = await environments.web.getTransformedHtml('index');
                    return createRequestHandler(renderer, template);
                  }),
                );
              } else {
                const handler = loadHandler(distDir);
                ctx.server.middlewares.use(ssrMiddleware(() => handler));
              }
            },
          },
        });
      });

      api.onAfterBuild(async ({ stats }) => {
        // 构建失败时产物不完整，继续处理会抛出其他错误，掩盖构建错误
        if (stats?.hasErrors()) return;
        const { webDir, serverDir, cacheDir, template } = getDistPaths(distDir);
        // 项目可能是 ESM 包，服务端产物是 CommonJS
        fs.writeFileSync(path.join(serverDir, 'package.json'), '{ "type": "commonjs" }\n');
        // HTML 模版只给服务端使用，避免静态服务器把它当成首页
        fs.renameSync(path.join(webDir, 'index.html'), template);
        // 上次构建的 ISR 缓存属于旧的代码
        fs.rmSync(cacheDir, { recursive: true, force: true });
        if (prerender) {
          const { indexedPaths, hasSitemapEndpoint } = await prerenderPages(distDir);
          logger.info(`gemkit: prerendered pages to ${path.relative(rootPath, webDir)}`);
          const sitemapFile = path.join(webDir, 'sitemap.xml');
          if (config.site && sitemapOption !== false && !hasSitemapEndpoint && !fs.existsSync(sitemapFile)) {
            const exclude = typeof sitemapOption === 'object' ? sitemapOption.exclude : undefined;
            const urls = indexedPaths
              .filter((pathname) => !exclude?.(pathname))
              .sort()
              .map((pathname) => new URL(pathname, config.site).href);
            if (urls.length) {
              fs.writeFileSync(sitemapFile, formatSitemap(urls));
              logger.info(`gemkit: wrote sitemap.xml (${urls.length} URLs)`);
            }
          }
        }
        // 单页应用不需要预渲染也能静态托管
        if (prerender || spa) await writeFallbackPages(distDir, spa, clientRoutes);
        if (adapter) {
          const handlerFile = path.join(serverDir, 'handler.js');
          await adapter.write({
            rootPath,
            srcDir,
            distDir,
            webDir,
            serverDir,
            cacheDir,
            handlerFile,
            template: fs.readFileSync(template, 'utf8'),
          });
          logger.info(`gemkit: wrote ${adapter.name} output`);
        } else {
          // 平台会压缩响应，Node.js 服务器直接提供压缩好的文件
          await precompress(webDir);
          logger.info(`gemkit: precompressed ${path.relative(rootPath, webDir)}`);
        }
      });
    },
  };
}

/** `gemkit sync`：执行插件的 `setup` 生成 `.gemkit`，不构建，类型检查前使用 */
export async function sync(cwd = process.cwd()) {
  const { content } = await loadConfig({ cwd });
  const rsbuild = await createRsbuild({ cwd, config: content, loadEnv: true });
  await rsbuild.initConfigs();
  logger.info('gemkit: generated .gemkit');
}
