# Project structure

Gemkit looks for pages in `src/pages` by default.
Use [`srcDir`](../reference/001-config.md#srcdir) to change the source directory.

```
src/
  pages/
    _layout.ts         root layout, render `<gemkit-outlet>` for child routes
    _error.ts          error page, also the 404 page of unmatched paths
    index.ts           /
    about.ts           /about
    blog/
      _layout.ts       nested layout, kept when navigating between /blog/* pages
      index.ts         /blog
      [slug].ts        /blog/:slug
      [slug].server.ts data and actions for /blog/:slug
      [...rest].ts     /blog/*
  locales/
    en.json            default language, no path prefix
    zh.json            /zh/*
```

Only the `pages` directory is required; `locales` is only needed for [i18n](./009-i18n.md). Layouts are
optional; without `_layout.ts`, pages are rendered directly in the root outlet.

## App files

Besides `pages` and `locales`, these optional files configure the app:

| File                | Purpose                                                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `src/app.ts`        | Imported before routes, for global styles, stores and other setup.                                                               |
| `src/app.server.ts` | `handle` and `handleError` for server requests.                                                                                  |
| `src/app.client.ts` | Runs only on the client, imported after `src/app.ts`, for example to register a service worker; `handleError` for client errors. |
| `src/worker.ts`     | Other Cloudflare Worker exports, see [Deploy](./014-platforms.md#cloudflare).                                                    |
| `src/index.html`    | Custom HTML template.                                                                                                            |
| `src/elements/*.ts` | Elements imported automatically from `app-*` tags (see below).                                                                   |

Gemkit updates or adds `<title>` in `<head>` and inserts the page before `</body>` by default.
Use `<!--gemkit-body-->` in the template to choose a different insertion point.

Elements in `src/elements` can be used in templates without importing them. `src/elements/counter.ts`
is the element `app-counter`; change it or add other elements with the
[`gem.autoImport`](../reference/001-config.md#gem) plugin option. This is implemented by
[unplugin-gem](https://github.com/mantou132/gem/tree/main/packages/unplugin-gem).

## Generated files

When the dev server starts, Gemkit writes the route table, entry points and type declarations to `.gemkit/`.
After changing routes, run [`gemkit sync`](../reference/003-cli.md#gemkit-sync) to refresh types without starting the server.
The build writes client assets and prerendered pages to `dist/web/` and the server bundle to `dist/server/`.
See [Configuration](../reference/001-config.md#generated-files) and [Deploy](./011-deploy.md).
