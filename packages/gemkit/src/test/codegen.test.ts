import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, snapshot } from 'node:test';

import { generate, scanPages } from '../plugin/codegen';

snapshot.setDefaultSnapshotSerializers([(v) => v]);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemkit-'));
after(() => fs.rmSync(tmpDir, { recursive: true }));

/** Create a file in the temporary directory with specified content, return to the root directory */
function createFixture(files: (string | [file: string, content: string])[]) {
  const root = fs.mkdtempSync(path.join(tmpDir, 'app-'));
  for (const item of files) {
    const [file, content] = typeof item === 'string' ? [item, item.endsWith('.json') ? '{}' : ''] : item;
    const fullPath = path.join(root, file);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content);
  }
  return root;
}

test('init: the app provides the Gem runtime shared by Gemkit and SSR', ({ assert }) => {
  const root = createFixture([]);
  require('../../bin/init.js').init(root);
  const app = require(path.join(root, 'package.json'));
  const gem = app.dependencies['@mantou/gem'];
  assert.equal(typeof gem, 'string');
  // Separate Gem copies break the TemplateResult instanceof check during prerendering.
  for (const pkg of [require('../../package.json'), require('../../../gem-ssr/package.json')]) {
    assert.equal(pkg.dependencies?.['@mantou/gem'], undefined);
    assert.equal(pkg.peerDependencies?.['@mantou/gem'], gem);
  }
});

const pageFiles: (string | [string, string])[] = [
  'src/pages/_layout.ts',
  'src/pages/_error.ts',
  'src/pages/_utils.ts',
  'src/pages/index.ts',
  'src/pages/about.ts',
  'src/pages/[id].ts',
  'src/pages/[id].test.ts',
  'src/pages/types.d.ts',
  'src/pages/blog/_layout.ts',
  'src/pages/blog/index.ts',
  'src/pages/blog/[slug].ts',
  ['src/pages/blog/[slug].server.ts', 'export const load = () => ({});'],
  'src/pages/blog/new.ts',
  'src/pages/files/[...path].ts',
  'src/pages/files/[name].ts',
  'src/pages/files/new.ts',
  'src/pages/rss.xml.server.ts',
  'src/pages/api/index.server.ts',
  'src/pages/api/likes/[slug].server.ts',
  'src/pages/api/likes/top.server.ts',
];

test('scanPages: discovers pages, layouts, and tag names', ({ assert }) => {
  const root = createFixture(pageFiles);
  const pagesDir = path.join(root, 'src/pages');
  const { root: layout, error } = scanPages(pagesDir);
  const rel = (file?: string) => file && path.relative(pagesDir, file);

  assert.equal(layout.tag, 'gemkit-layout-root');
  assert.equal(rel(layout.file), '_layout.ts');
  // Files starting with `_`, `.d.ts`, and test files are not pages; pages in directories without a layout belong to the parent layout.
  assert.deepEqual(
    layout.pages.map(({ pattern, tag }) => [pattern, tag]),
    [
      ['/:id', 'gemkit-page-id'],
      ['/about', 'gemkit-page-about'],
      ['/files/*', 'gemkit-page-files-path'],
      ['/files/:name', 'gemkit-page-files-name'],
      ['/files/new', 'gemkit-page-files-new'],
      ['/', 'gemkit-page-index'],
    ],
  );

  assert.equal(layout.layouts.length, 1);
  const [{ patterns, layout: blog }] = layout.layouts;
  assert.deepEqual(patterns, ['/blog/*']);
  assert.equal(blog.tag, 'gemkit-layout-blog');
  assert.equal(rel(blog.file), 'blog/_layout.ts');
  assert.deepEqual(
    blog.pages.map(({ pattern, tag, server }) => [pattern, tag, rel(server)]),
    [
      ['/blog/:slug', 'gemkit-page-blog-slug', 'blog/[slug].server.ts'],
      ['/blog', 'gemkit-page-blog-index', undefined],
      ['/blog/new', 'gemkit-page-blog-new', undefined],
    ],
  );

  assert.deepEqual(error && { ...error, file: rel(error.file) }, { file: '_error.ts', tag: 'gemkit-page-error' });
});

test('scanPages: treats a standalone `*.server.ts` file as an API route', ({ assert }) => {
  const root = createFixture(pageFiles);
  const pagesDir = path.join(root, 'src/pages');
  const { endpoints } = scanPages(pagesDir);
  assert.deepEqual(
    endpoints.map(({ pattern, file }) => [pattern, path.relative(pagesDir, file)]),
    [
      ['/api/likes/top', 'api/likes/top.server.ts'],
      ['/api/likes/:slug', 'api/likes/[slug].server.ts'],
      ['/api', 'api/index.server.ts'],
      ['/rss.xml', 'rss.xml.server.ts'],
    ],
  );
});

test('scanPages: handles projects without layouts or error pages', ({ assert }) => {
  const root = createFixture(['src/pages/index.ts']);
  const { root: layout, error } = scanPages(path.join(root, 'src/pages'));
  assert.equal(layout.tag, '');
  assert.equal(layout.file, undefined);
  assert.equal(error, undefined);
});

test('scanPages: rejects duplicate tag names', ({ assert }) => {
  const root = createFixture(['src/pages/a-b.ts', 'src/pages/a_b.ts']);
  assert.throws(() => scanPages(path.join(root, 'src/pages')), /have the same tag `gemkit-page-a-b`/);
});

test('scanPages: rejects API routes that conflict with page paths', ({ assert }) => {
  const root = createFixture(['src/pages/post/[id].ts', 'src/pages/post/[slug].server.ts']);
  assert.throws(() => scanPages(path.join(root, 'src/pages')), /have the same path `\/post\/:slug`/);
  const index = createFixture(['src/pages/blog.ts', 'src/pages/blog/index.server.ts']);
  assert.throws(() => scanPages(path.join(index, 'src/pages')), /have the same path `\/blog`/);
});

test('scanPages: excludes groups from URLs and applies group layouts to descendant routes', ({ assert }) => {
  const root = createFixture([
    'src/pages/index.ts',
    'src/pages/(marketing)/_layout.ts',
    'src/pages/(marketing)/about.ts',
    'src/pages/(marketing)/(legal)/terms.ts',
    'src/pages/(marketing)/blog/_layout.ts',
    'src/pages/(marketing)/blog/index.ts',
    'src/pages/(app)/_layout.ts',
    ['src/pages/(app)/_layout.server.ts', 'export const ssr = false;'],
    'src/pages/(app)/settings.ts',
    'src/pages/(app)/api.server.ts',
  ]);
  const { root: layout, endpoints } = scanPages(path.join(root, 'src/pages'));
  assert.deepEqual(
    layout.pages.map(({ pattern }) => pattern),
    ['/'],
  );
  assert.deepEqual(
    layout.layouts.map(({ patterns, layout: { tag, ssr } }) => [tag, ssr, patterns]),
    [
      ['gemkit-layout-app', false, ['/settings']],
      ['gemkit-layout-marketing', true, ['/terms', '/about', '/blog/*']],
    ],
  );
  assert.deepEqual(
    layout.layouts[1].layout.pages.map(({ pattern, tag }) => [pattern, tag]),
    [
      ['/terms', 'gemkit-page-marketing-legal-terms'],
      ['/about', 'gemkit-page-marketing-about'],
    ],
  );
  assert.deepEqual(
    endpoints.map(({ pattern }) => pattern),
    ['/api'],
  );
});

test('scanPages: rejects duplicate page paths across route groups', ({ assert }) => {
  const root = createFixture(['src/pages/(a)/about.ts', 'src/pages/(b)/about.ts']);
  assert.throws(() => scanPages(path.join(root, 'src/pages')), /have the same path `\/about`/);
});

test('generate: shares a layout template across routes in a group', ({ assert }) => {
  const root = createFixture(['src/pages/(site)/_layout.ts', 'src/pages/(site)/a.ts', 'src/pages/(site)/b.ts']);
  generate(root, {});
  const routes = fs.readFileSync(path.join(root, '.gemkit/routes.ts'), 'utf8');
  assert.equal(routes.match(/<gemkit-layout-site /g)?.length, 1);
  assert.match(routes, /layout0\("\/a"\),\n\s+layout0\("\/b"\),/);
});

test('generate: native streaming is an opt-in server setting', ({ assert }) => {
  const root = createFixture(['src/pages/index.ts']);
  const read = (file: string) => fs.readFileSync(path.join(root, '.gemkit', file), 'utf8');
  generate(root, {});
  assert.doesNotMatch(read('server.ts'), /nativeStreaming/);
  generate(root, { nativeStreaming: true });
  assert.match(read('server.ts'), /nativeStreaming: true/);
  assert.doesNotMatch(read('client.ts'), /nativeStreaming/);
});

test('generate: emits route and entry files', ({ assert }) => {
  const root = createFixture([
    ...pageFiles,
    'src/app.ts',
    'src/app.server.ts',
    'src/locales/en.json',
    'src/locales/zh-CN.json',
  ]);
  generate(root, { title: 'Site', titleTemplate: '%s | Site' });
  const genDir = path.join(root, '.gemkit');
  const read = (file: string) => fs.readFileSync(path.join(genDir, file), 'utf8');

  assert.deepEqual(fs.readdirSync(genDir).sort(), [
    '.gitignore',
    'api.ts',
    'client-build.json',
    'client.ts',
    'env.d.ts',
    'i18n.ts',
    'links.ts',
    'package.json',
    'routes.ts',
    'server.ts',
    'tsconfig.json',
    'types',
  ]);
  // Ignore the generated directory itself
  assert.equal(read('.gitignore'), '*\n');
  assert.equal(read('package.json'), '{ "type": "module", "sideEffects": true }\n');
  assert.snapshot(read('routes.ts'));

  const i18n = read('i18n.ts');
  assert.match(i18n, /export const languages = \["en","zh-CN"\];/);
  assert.match(i18n, /export const defaultLanguage = 'en';/);
  assert.match(i18n, /"zh-CN": \(\) => import\("..\/src\/locales\/zh-CN.json"\),/);

  const client = read('client.ts');
  assert.match(client, /import "..\/src\/app";/);
  assert.match(client, /startClient\(\{"title":"Site","titleTemplate":"%s \| Site"\}\);/);

  const server = read('server.ts');
  // The server uses page route matching from `routes.ts`; API routes are only defined in the server entry point.
  assert.doesNotMatch(server, /pattern: '\/blog/);
  assert.match(
    server,
    /\{ pattern: '\/api\/likes\/:slug', load: \(\) => import\("..\/src\/pages\/api\/likes\/\[slug\].server"\) \},/,
  );
  assert.doesNotMatch(read('routes.ts'), /api/);
  assert.match(server, /'gemkit-page-blog-slug': \(\) => import\("..\/src\/pages\/blog\/\[slug\].server"\),/);
  assert.match(server, /import \* as appServerModule from "..\/src\/app.server";/);
  assert.match(server, /^ {2}appServerModule,$/m);
  // Client router cannot reference `*.server.ts`
  assert.doesNotMatch(read('routes.ts'), /\.server/);

  // Only importing type declarations from server-side modules will cause them to be stripped during build.
  assert.snapshot(read('api.ts'));

  assert.deepEqual(JSON.parse(read('tsconfig.json')), {
    compilerOptions: {
      paths: {
        '$gemkit/i18n': ['./i18n.ts'],
        '$gemkit/api': ['./api.ts'],
        '$gemkit/links': ['./links.ts'],
        'src/*': ['../src/*'],
      },
      rootDirs: ['../src', './types'],
    },
    files: ['./env.d.ts', './auto-import.d.ts'],
    include: ['../**/*'],
  });
});

test('generate: derives parameter types for pages, layouts, and API routes from file paths', ({ assert }) => {
  const root = createFixture([
    'src/pages/_layout.ts',
    'src/pages/index.ts',
    'src/pages/[lang]/_layout.ts',
    'src/pages/[lang]/_layout.server.ts',
    'src/pages/[lang]/(docs)/_layout.ts',
    'src/pages/[lang]/(docs)/[...path].ts',
    'src/pages/[lang]/blog/[slug].ts',
    'src/pages/[lang]/blog/[slug].server.ts',
    'src/pages/api/likes/[slug].server.ts',
  ]);
  generate(root, {});
  const typesDir = path.join(root, '.gemkit/types/pages');
  const params = (file: string) =>
    /export type Params = (.*);/.exec(fs.readFileSync(path.join(typesDir, file), 'utf8'))?.[1];

  assert.equal(params('_layout.$types.d.ts'), '{}');
  assert.equal(params('index.$types.d.ts'), '{}');
  // Layout does not include child route parameters. Route groups are not part of the path.
  assert.equal(params('[lang]/_layout.$types.d.ts'), '{ "lang": string }');
  assert.equal(params('[lang]/(docs)/_layout.$types.d.ts'), '{ "lang": string }');
  assert.equal(params('[lang]/(docs)/[...path].$types.d.ts'), '{ "lang": string; "path": string }');
  // Page and server modules use the same type file
  assert.equal(params('[lang]/blog/[slug].$types.d.ts'), '{ "lang": string; "slug": string }');
  assert.equal(params('api/likes/[slug].$types.d.ts'), '{ "slug": string }');
  const read = (file: string) => fs.readFileSync(path.join(typesDir, file), 'utf8');
  // API routes have only the type for the handler function
  const endpoint = read('api/likes/[slug].$types.d.ts');
  assert.match(endpoint, /export type ServerContext = Context<Params>;/);
  assert.match(endpoint, /export type Handler = RequestHandler<Params>;/);
  assert.doesNotMatch(endpoint, /Actions|ServerData|RouteContext|Paths/);
  // When a server module exists, `ServerData` is the result of its `load`, with the path relative to the source code.
  const post = read('[lang]/blog/[slug].$types.d.ts');
  assert.match(post, /export type ServerData = typeof import\("\.\/\[slug\]\.server"\) extends/);
  const routeContext = /export type RouteContext = Route<Params, ServerData>;/;
  assert.match(post, routeContext);
  assert.match(read('[lang]/_layout.$types.d.ts'), routeContext);
  assert.match(read('index.$types.d.ts'), routeContext);
  assert.match(post, /export type Actions = /);
  assert.match(post, /export type Paths = /);
  assert.match(read('index.$types.d.ts'), /export type ServerData = undefined;/);
  // The form can be submitted to upper layout and its own actions, from outer to inner, relative to the source code.
  assert.match(
    post,
    /export type FormActions = MergeActions<\[typeof import\("\.\.\/_layout\.server"\), typeof import\("\.\/\[slug\]\.server"\)\]>;/,
  );
  assert.match(
    read('[lang]/(docs)/[...path].$types.d.ts'),
    /export type FormActions = MergeActions<\[typeof import\("\.\.\/_layout\.server"\)\]>;/,
  );
  assert.match(read('index.$types.d.ts'), /export type FormActions = MergeActions<\[\]>;/);
  // `paths` is valid only for pages
  assert.doesNotMatch(read('[lang]/_layout.$types.d.ts'), /Paths/);

  // Routes that are deleted or renamed no longer have type files.
  fs.renameSync(
    path.join(root, 'src/pages/api/likes/[slug].server.ts'),
    path.join(root, 'src/pages/api/likes/[id].server.ts'),
  );
  fs.rmSync(path.join(root, 'src/pages/[lang]/blog'), { recursive: true });
  generate(root, {});
  assert.equal(params('api/likes/[id].$types.d.ts'), '{ "id": string }');
  assert.equal(fs.existsSync(path.join(typesDir, 'api/likes/[slug].$types.d.ts')), false);
  assert.equal(fs.existsSync(path.join(typesDir, '[lang]/blog')), false, 'Empty directories are also deleted');
});

test('generate: warns and omits API routes with reserved path segments from `$gemkit/api`', ({ assert }) => {
  const root = createFixture([
    'src/pages/api/then/[id].server.ts',
    'src/pages/api/items/GET.server.ts',
    'src/pages/api/user-info.server.ts',
    // Parameter name is not a static part of the path
    'src/pages/api/likes/[then].server.ts',
  ]);
  const { warnings } = generate(root, {});
  assert.deepEqual(warnings, [
    'gemkit: `src/pages/api/items/GET.server.ts` is not in `$gemkit/api`, `GET` in its path is reserved, rename it or use `fetch`',
    'gemkit: `src/pages/api/then/[id].server.ts` is not in `$gemkit/api`, `then` in its path is reserved, rename it or use `fetch`',
  ]);
  const api = fs.readFileSync(path.join(root, '.gemkit/api.ts'), 'utf8');
  assert.doesNotMatch(api, /"then"|"GET"|items/);
  assert.match(api, /"user-info": EndpointMethods/);
  assert.match(api, /\(then: string\): EndpointMethods/);
  // The server still handles these routes.
  assert.match(fs.readFileSync(path.join(root, '.gemkit/server.ts'), 'utf8'), /pattern: '\/api\/then\/:id'/);
});

test('generate: places the root catch-all route after the home page', ({ assert }) => {
  const root = createFixture(['src/pages/index.ts', 'src/pages/[...rest].ts', 'src/pages/files/[...path].ts']);
  generate(root, {});
  const routes = fs.readFileSync(path.join(root, '.gemkit/routes.ts'), 'utf8');
  // `*` matches an empty fragment, so `/` must come before `/*`.
  assert.deepEqual(
    [...routes.matchAll(/pageRoute\("([^"]+)"/g)].map(([, pattern]) => pattern),
    ['/files/*', '/', '/*'],
  );
});

test('generate: supports projects without language files', ({ assert }) => {
  const root = createFixture(['src/pages/index.ts']);
  generate(root, {});
  const i18n = fs.readFileSync(path.join(root, '.gemkit/i18n.ts'), 'utf8');
  assert.match(i18n, /export const i18n = undefined;/);
  assert.match(i18n, /export const languages: string\[\] = \[\];/);
});

test('generate: rejects missing default languages', ({ assert }) => {
  const root = createFixture(['src/pages/index.ts', 'src/locales/en.json']);
  assert.throws(() => generate(root, { defaultLanguage: 'fr' }), /not found `src\/locales\/fr.json`/);
});

test('generate: prefixes paths even for the default language', ({ assert }) => {
  const root = createFixture(['src/pages/index.ts', 'src/locales/en.json', 'src/locales/zh.json']);
  generate(root, { prefixDefaultLanguage: true });
  const i18n = fs.readFileSync(path.join(root, '.gemkit/i18n.ts'), 'utf8');
  assert.match(i18n, /export const prefixDefaultLanguage = true;/);
  const server = fs.readFileSync(path.join(root, '.gemkit/server.ts'), 'utf8');
  assert.match(server, /^ {2}prefixDefaultLanguage,$/m);
});

test('generate: resolves pages and language files in custom directories', ({ assert }) => {
  const root = createFixture(['theme/pages/index.ts', 'theme/locales/en.json', 'theme/app.ts']);
  generate(root, { srcDir: 'theme' });
  const read = (file: string) => fs.readFileSync(path.join(root, '.gemkit', file), 'utf8');
  assert.match(
    read('routes.ts'),
    /import\(\/\* webpackChunkName: "gemkit-page-index" \*\/ "..\/theme\/pages\/index"\)/,
  );
  assert.match(read('i18n.ts'), /"en": \(\) => import\("..\/theme\/locales\/en.json"\),/);
  assert.match(read('client.ts'), /import "..\/theme\/app";/);
  assert.throws(
    () => generate(root, { srcDir: 'theme', defaultLanguage: 'fr' }),
    /not found `theme\/locales\/fr.json`/,
  );
});

test('scanPages: propagates `ssr = false` from layouts and detects `load` exports', ({ assert }) => {
  const root = createFixture([
    'src/pages/_layout.ts',
    'src/pages/index.ts',
    ['src/pages/index.server.ts', 'export async function load() {}'],
    'src/pages/play.ts',
    ['src/pages/play.server.ts', "export const ssr = false;\nexport { load } from './data';"],
    'src/pages/app/_layout.ts',
    ['src/pages/app/_layout.server.ts', 'export const ssr = false;\nexport const prerender = false;'],
    'src/pages/app/index.ts',
    ['src/pages/app/index.server.ts', "export * from './data';"],
    'src/pages/app/settings/_layout.ts',
    'src/pages/app/settings/index.ts',
  ]);
  const { root: layout } = scanPages(path.join(root, 'src/pages'));
  const pick = ({ tag, ssr, load }: { tag: string; ssr: boolean; load: boolean }) => [tag, ssr, load];
  assert.deepEqual(pick(layout), ['gemkit-layout-root', true, false]);
  assert.deepEqual(layout.pages.map(pick), [
    ['gemkit-page-index', true, true],
    ['gemkit-page-play', false, true],
  ]);
  const [{ layout: app }] = layout.layouts;
  assert.deepEqual(pick(app), ['gemkit-layout-app', false, false]);
  // `export *` is ambiguous. Assuming it exports `load`.
  assert.deepEqual(app.pages.map(pick), [['gemkit-page-app-index', false, true]]);
  const [{ layout: settings }] = app.layouts;
  assert.deepEqual(
    [pick(settings), ...settings.pages.map(pick)],
    [
      ['gemkit-layout-app-settings', false, false],
      ['gemkit-page-app-settings-index', false, false],
    ],
  );
});

test('generate: runs `src/app.ts` only on the client when the root layout sets `ssr = false`', ({ assert }) => {
  const root = createFixture([
    'src/pages/_layout.ts',
    ['src/pages/_layout.server.ts', 'export const ssr = false;'],
    'src/pages/_error.ts',
    'src/pages/index.ts',
    'src/app.ts',
    'src/app.client.ts',
  ]);
  assert.deepEqual(generate(root, {}), { spa: true, clientRoutes: true, warnings: [] });
  const read = (file: string) => fs.readFileSync(path.join(root, '.gemkit', file), 'utf8');
  const routes = read('routes.ts');
  // Replace with an empty module during server-side build.
  assert.match(routes, /import \* as RootLayout from "..\/src\/pages\/_layout\?gemkit-client";/);
  assert.match(
    routes,
    /load: \(\) => import\(\/\* webpackChunkName: "gemkit-page-error" \*\/ "..\/src\/pages\/_error\?gemkit-client"\)/,
  );
  assert.match(
    routes,
    /load: \(\) => import\(\/\* webpackChunkName: "gemkit-page-index" \*\/ "..\/src\/pages\/index\?gemkit-client"\), ssr: false \}/,
  );
  // Without `load`, the client will not request data.
  assert.match(routes, /load: async \(\) => RootLayout, server: true, noLoad: true, ssr: false \}/);
  assert.match(
    read('client.ts'),
    /import "..\/src\/app";\nimport \* as appClient from "..\/src\/app.client";\nimport '.\/routes';/,
  );
  assert.match(read('client.ts'), /startClient\(.*, appClient\);/);
  assert.doesNotMatch(read('server.ts'), /src\/app/);

  const ssr = createFixture(['src/pages/_layout.ts', 'src/pages/index.ts', 'src/app.ts', 'src/app.client.ts']);
  assert.deepEqual(generate(ssr, {}), { spa: false, clientRoutes: false, warnings: [] });
  // Output the shell page as fallback page when `ssr = false` is present.
  const mixed = createFixture([
    'src/pages/index.ts',
    'src/pages/play.ts',
    ['src/pages/play.server.ts', 'export const ssr = false;'],
  ]);
  assert.deepEqual(generate(mixed, {}), { spa: false, clientRoutes: true, warnings: [] });
  assert.match(fs.readFileSync(path.join(ssr, '.gemkit/server.ts'), 'utf8'), /import "..\/src\/app";/);
  assert.doesNotMatch(fs.readFileSync(path.join(ssr, '.gemkit/server.ts'), 'utf8'), /app.client/);
});

test('generate: tracks page paths and parameters as files change', ({ assert }) => {
  const root = createFixture([
    'src/pages/index.ts',
    'src/pages/_error.ts',
    'src/pages/api.server.ts',
    'src/pages/(app)/_layout.ts',
    'src/pages/(app)/[id]/[...rest].ts',
    'src/pages/about.ts',
  ]);
  const modules = path.join(root, 'node_modules/@mantou');
  fs.mkdirSync(modules, { recursive: true });
  fs.symlinkSync(path.resolve(__dirname, '../..'), path.join(modules, 'gemkit'), 'dir');
  generate(root, {});
  const file = path.join(root, '.gemkit/links.ts');
  const links = require(file);
  assert.deepEqual(links.routes, {
    '/': { pattern: '/' },
    '/about': { pattern: '/about' },
    '/:id/*': { pattern: '/:id/*', rest: 'rest' },
  });
  assert.equal(links.path('/'), '/');
  assert.equal(links.path('/:id/*', { id: 'a/b #', rest: 'x/y' }), '/a%2Fb%20%23/x/y');
  fs.renameSync(path.join(root, 'src/pages/(app)/[id]'), path.join(root, 'src/pages/(app)/[gid]'));
  fs.unlinkSync(path.join(root, 'src/pages/index.ts'));
  generate(root, {});
  fs.writeFileSync(
    path.join(root, 'check.ts'),
    `import { path, routes } from './.gemkit/links';
    path('/about');
    path('/:gid/*', { gid: '42', rest: 'a/b' });
    // @ts-expect-error Page deleted
    routes['/'];
    // @ts-expect-error Parameter renamed
    path('/:id/*', { id: '42', rest: 'a/b' });
    // @ts-expect-error Missing parameter
    path('/:gid/*');
    // @ts-expect-error Incorrect parameter name
    path('/:gid/*', { id: '42', rest: 'a/b' });
    // @ts-expect-error Static pages do not accept parameters
    path('/about', {});
    `,
  );
  execFileSync(
    'tsc',
    ['--strict', '--noEmit', '--skipLibCheck', '--module', 'preserve', '--target', 'esnext', 'check.ts'],
    {
      cwd: root,
      stdio: 'inherit',
    },
  );
});

test('supports language directories and nested route groups without locale prefixes', ({ assert }) => {
  const root = createFixture([
    'src/locales/en/basic.json',
    'src/locales/ja/basic.json',
    'src/pages/index.ts',
    'src/pages/(app)/_layout.ts',
    ['src/pages/(app)/_layout.server.ts', 'export const ssr = false;\nexport const localePrefix = false;'],
    'src/pages/(app)/games.ts',
    'src/pages/(app)/room/[id].ts',
  ]);
  generate(root, { localeFile: 'basic.json', prefixDefaultLanguage: true });
  const code = fs.readFileSync(path.join(root, '.gemkit/i18n.ts'), 'utf8');
  assert.match(code, /ja\/basic.json/);
  assert.match(code, /export const i18n: I18n</);
  assert.doesNotMatch(code, /export const usesLocalePrefix|preloadFallback/);
  assert.match(code, /\["\/room\/:id",false\]/);
  assert.match(code, /\["\/games",false\]/);
  assert.match(code, /\["\/",true\]/);
});
