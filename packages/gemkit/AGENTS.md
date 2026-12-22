# Gemkit

Rules for building [Gemkit](https://gemkit.gemjs.org/en/guide/) apps: Gem elements with file-based routing, layouts, i18n, SSR and SSG, built on Rsbuild.

Read Gem element syntax and best practices before writing components: @node_modules/@mantou/gem/AGENTS.md

## Project structure

- `src/pages/`: each file is a route; the default export is a Gem element marked with `@page()`, no `@customElement()`
  - `_layout.ts`: layout marked with `@layout()`, renders `<gemkit-outlet>` for child routes
  - `_error.ts`: error and 404 page (`title: ({ data }) => String(data?.status ?? 404)`)
  - `[slug].ts`, `[...rest].ts`: dynamic and catch-all routes (guard `decodeURIComponent(params.*)` with `try/catch` → `notFound()`)
  - `*.server.ts` next to a page: server-only `load`, `actions`, `paths`, `prerender`, `revalidate`; never import from client code
  - `*.server.ts` without a page: API / raw response route exporting `GET`, `POST`, etc. (e.g. `src/pages/sitemap.xml.server.ts`)
- `src/elements/`: `<app-*>` elements, auto-imported when used in templates
- `src/app.ts`: imported before pages on both server and client (global styles, stores)
- `src/app.server.ts`: `handle` and `handleError` for server requests
- `src/app.client.ts`: client-only `handleError` for client navigation errors, optional
- `src/locales/`: i18n JSON message files (`en.json`, `zh.json`, ...), optional

## Styling & Light DOM

- Gem elements and `@page` components render in **Light DOM by default** (no Shadow DOM unless `@shadow()` is applied).
- Global CSS and Tailwind CSS v4 (`@tailwindcss/postcss` + `@import "tailwindcss";`) work directly in Light DOM templates.
- Custom elements (`<app-*>`, `<gem-link>`) default to `display: inline`; set `display: block` on block-level custom elements in global CSS or via utility classes.
- `<gem-link>` has default host styles (`color: blue; text-decoration: underline`); reset `gem-link { color: inherit; text-decoration: none; }` in global base CSS when styling links with Tailwind or custom classes.

## Routing, i18n & Titles

- Use `<gem-link path="/...">` for internal SPA navigation — it automatically prepends the active locale `basePath`.
- Use plain `<a href=...>` for locale switchers (`localizePath(lang, path)`) and server-redirect routes (`*.server.ts` calling `redirect(302, ...)`).
- With `src/locales/`, the default language is **unprefixed** (`prefixDefaultLanguage: false` by default). Never hardcode `/${lang}/...`; always use `languages` and `localizePath` from `$gemkit/i18n` (including in `sitemap.xml.server.ts`).
- When `titleTemplate` is configured (e.g. `'%s | My Site'`), `formatTitle` applies the template whenever a page sets `title`, and falls back to the site `title` only when `title` is omitted. On the home page, omit `title` or pass a tagline — do not repeat the site name.

## Data, SSR & SSG

- Static routes are prerendered at build time by default. Export `prerender = false` (or `revalidate`) not only for pages reading `request` or `cookies`, but also for static routes that fetch live external data.
- Page `load` runs on both server and client — use isomorphic APIs only; Node.js APIs and secrets belong in `*.server.ts`.
- `load` results and server state must be JSON-serializable values.
- Declare `params` and `data` on pages with `@property`.
- Type routes with the generated `./<name>.$types` (`Params`, `ServerContext`, `ServerData`), and use `satisfies Actions` / `Handler` / `Load` / `Paths` instead of annotating parameters.
- Validate form actions with `action(schema, handler)` and API routes with `endpoint(schema, handler)`; submit forms with `formActions<FormActions>()`.
- `@server()` elements are server-only, `@lazy()` elements hydrate on demand, `@client()` elements render only in the browser.

## Docs

- Guide: https://gemkit.gemjs.org/en/guide/
- Config reference: https://gemkit.gemjs.org/en/reference/config
