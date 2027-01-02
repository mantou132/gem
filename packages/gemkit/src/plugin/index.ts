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

export interface GemkitOptions extends GemkitConfig {
  /**
   * Build and prerender all static routes and dynamically generated routes specified by `paths`
   * @default true
   */
  prerender?: boolean;
  /**
   * Generates `sitemap.xml` when `site` is configured and prerendered pages exist, without overriding when project customizes `sitemap.xml.server.ts`.
   * @default true
   */
  sitemap?: boolean;
  /**
   * Deployment platform. Outputs files required by the platform. By default, detects platform via environment variables or Wrangler configuration.
   * Use Node.js (`gemkit start` or static hosting) when not recognized or is `false`.
   */
  adapter?: GemkitAdapter | false;
  /**
   * Options passed to `unplugin-gem`, with all features enabled by default except `resolvePath`.
   * Merge default values of `autoImport` and Gemkit. Keys are package names or aliases, not file paths; `src` is an alias for `<srcDir>`.
   * The `<app-foo>` is automatically imported from `src/elements/foo`. Setting `elements.src` will override it.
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

/** The chunk for dynamically imported layouts and pages is named by tag, returning the corresponding JS and CSS files for the tag, including split public chunks. */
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

// The Worker entrypoint for Wrangler is derived from Gemkit. Other uses of Workers may exist within the project.
const isGemkitWorker = (file: string) =>
  fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('dist/cloudflare/index.js');

/** Determine the platform based on environment variables set during platform construction or Wrangler configuration. Fall back to Node.js if not identified. */
function detectAdapter(rootPath: string): GemkitAdapter | undefined {
  if (process.env.VERCEL) return vercel();
  if (process.env.NETLIFY) return netlify();
  if (process.env.WORKERS_CI || WRANGLER_FILES.some((file) => isGemkitWorker(path.join(rootPath, file)))) {
    return cloudflare();
  }
}

const AUTO_IMPORT_MEMBERS = {
  '@mantou/gem/lib/agent': ['agentTool'],
  '@mantou/gemkit': [
    'page',
    'layout',
    'server',
    'ssr',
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

// Only handles page, page data, form submission, and API route requests. All other requests are passed to Rsbuild.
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
      // Convert to `Request` and `Response`, without replacing global `Request` and `Response`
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
 * The 404 page for static hosting is omitted if the layout cannot be prerendered.
 * Single-page application (root layout `ssr = false`) content and path-agnostic, outputs as `200.html` as a fallback page for all paths;
 * Applications with `ssr = false` output the shell page as `200.html`, with all routes rendered on the client side.
 * For paths without prerendering, such as dynamically rendered paths that render only on the client side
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

const NOINDEX_META = /<meta\b(?=[^>]*\bname=["']robots["'])(?=[^>]*\bcontent=["'][^"']*\bnoindex\b)/i;

/** Prerender all static routes and dynamically generated routes specified by `paths`, returning paths with status 200, no redirects, and indexable. */
async function prerenderPages(distDir: string) {
  const { webDir, cacheDir } = getDistPaths(distDir);
  const { renderer, template: html } = await loadRenderer(distDir);
  const paths = await renderer.getPaths();
  const indexedPaths: string[] = [];
  // Each request's state is isolated and can be rendered in parallel.
  await Promise.all(
    Array.from({ length: PRERENDER_CONCURRENCY }, async () => {
      for (let pathname = paths.shift(); pathname !== undefined; pathname = paths.shift()) {
        const result = await prerenderPage(renderer, html, pathname);
        if (!result) continue;
        // Write page content to cache using ISR, and `gemkit start` triggers revalidation to re-render.
        const isr = (await renderer.getRevalidate(pathname)) !== undefined;
        await writeFiles(isr ? cacheDir : webDir, result.files);
        const pageHtml = result.files.get(path.posix.join(pathname, 'index.html')) || '';
        if (result.status === 200 && !NOINDEX_META.test(pageHtml)) {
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
      // Always use Node.js during development.
      const adapter = isDev || adapterOption === false ? undefined : adapterOption || detectAdapter(rootPath);

      // Create a `.gemkit` directory and write `generateHandler` into it.
      // Generate warnings (e.g., API routes cannot be accessed via `$gemkit/api`), and output them only after content changes during development.
      let lastWarnings = '';
      const logWarnings = (warnings: string[]) => {
        if (warnings.join('\n') === lastWarnings) return;
        lastWarnings = warnings.join('\n');
        warnings.forEach((warning) => logger.warn(warning));
      };
      const { spa, clientRoutes, warnings } = generate(rootPath, config);
      logWarnings(warnings);
      const handlerEntry = adapter && generateHandler(rootPath, adapter.runtime);

      // Regenerate when pages or language files are added or deleted.
      if (isDev) {
        const watcher = fs.watch(srcDir, { recursive: true }, (_, filename) => {
          if (!filename || !/^(pages|locales)[/\\]|^app\./.test(filename)) return;
          // Errors during editing (e.g., duplicate tag names, temporary directory absence during renaming) should not cause the development server to exit.
          try {
            logWarnings(generate(rootPath, config).warnings);
          } catch (err) {
            logger.error(err);
          }
        });
        api.onCloseDevServer(() => watcher.close());
      }

      // After the client build is completed, write the chunk with version and route. The server build depends on the client build and starts only after that.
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
      // Generate dts before build; `gemkit sync` also executes only up to this point.
      // The swc plugin can only access the current working directory (cwd) in WASI and requires relative paths. Files are not regenerated if they exist, so they must be deleted to apply the latest configuration.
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

      // `*.server.ts` is intended for use only on the server side to prevent server-side code from leaking to the client.
      api.transform({ test: /\.server\.[cm]?[jt]s$/, environments: ['web'] }, ({ resourcePath }) => {
        throw new Error(`gemkit: \`${path.relative(rootPath, resourcePath)}\` can only be imported on the server`);
      });

      // Pages and layouts with `ssr = false` are not executed on the server side and are equivalent to `@client()` by being replaced with an empty module; element classes are used solely for reading options.
      api.transform(
        { test: /\.[cm]?[jt]s$/, resourceQuery: new RegExp(`[?&]${CLIENT_QUERY}\\b`), environments: ['node'] },
        () => 'export default class {}\n',
      );

      api.modifyRsbuildConfig((userConfig, { mergeRsbuildConfig }) => {
        const userTemplate = path.join(srcDir, 'index.html');
        return mergeRsbuildConfig(userConfig, {
          source: {
            // No `__elements.json` is generated without prerendering; clients directly request rendered elements from the server.
            define: {
              'process.env.GEMKIT_PRERENDER': JSON.stringify(String(prerender && !isDev)),
              'process.env.GEMKIT_SITE': JSON.stringify(config.site || ''),
            },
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
                  // Static named export, recognizable by Node.js ESM, can be imported even when the platform does not bundle the function.
                  ...(handlerEntry && { handler: { import: handlerEntry, library: { type: 'commonjs-static' } } }),
                },
              },
              output: {
                target: 'node',
                // Rsbuild requires `--experimental-vm-modules` to run ESM builds during development.
                module: false,
                distPath: { root: 'dist/server' },
              },
              dev: { hmr: false, lazyCompilation: false },
              // The platform's bundle function cannot handle dynamic `require` for loading chunks; each entry is output as a separate file.
              ...(handlerEntry && { splitChunks: false }),
              tools: {
                rspack: {
                  plugins: [gemPlugin()],
                  output: { asyncChunks: !handlerEntry },
                  // Import client-built version and route chunk for writing. Not required during development.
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
        // Incomplete artifacts on build failure. Further processing will throw additional errors, masking the original build failure.
        if (stats?.hasErrors()) return;
        const { webDir, serverDir, cacheDir, template } = getDistPaths(distDir);
        // The project might be an ESM package, but the server-side output is CommonJS.
        fs.writeFileSync(path.join(serverDir, 'package.json'), '{ "type": "commonjs" }\n');
        // The HTML template is intended for server-side use only to prevent static servers from treating it as the homepage.
        fs.renameSync(path.join(webDir, 'index.html'), template);
        // The ISR cache from the last build pertains to old code.
        fs.rmSync(cacheDir, { recursive: true, force: true });
        if (prerender) {
          const { indexedPaths, hasSitemapEndpoint } = await prerenderPages(distDir);
          logger.info(`gemkit: prerendered pages to ${path.relative(rootPath, webDir)}`);
          const sitemapFile = path.join(webDir, 'sitemap.xml');
          if (config.site && sitemapOption && !hasSitemapEndpoint && !fs.existsSync(sitemapFile)) {
            const urls = indexedPaths.sort().map((pathname) => new URL(pathname, config.site).href);
            if (urls.length) {
              fs.writeFileSync(sitemapFile, formatSitemap(urls));
              logger.info(`gemkit: wrote sitemap.xml (${urls.length} URLs)`);
            }
          }
        }
        // Single-page applications do not require prerendering to be statically hosted.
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
          // The platform compresses responses. The Node.js server directly serves the compressed files.
          await precompress(webDir);
          logger.info(`gemkit: precompressed ${path.relative(rootPath, webDir)}`);
        }
      });
    },
  };
}

/** `gemkit sync`: Executes the plugin's `setup` to generate `.gemkit`, without building, to be used prior to type checking. */
export async function sync(cwd = process.cwd()) {
  const { content } = await loadConfig({ cwd });
  const rsbuild = await createRsbuild({ cwd, config: content, loadEnv: true });
  await rsbuild.initConfigs();
  logger.info('gemkit: generated .gemkit');
}
