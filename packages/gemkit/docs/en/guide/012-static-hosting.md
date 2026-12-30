# Static hosting

Deploy `dist/web` to a static host such as Netlify, Cloudflare Pages or an object storage with a CDN.
- Routes are directories with an `index.html`, so no SPA rewrite is needed.
- Use the generated `404.html` for unmatched paths. Most static hosts do this automatically.
- Cache hashed files under `/static/` (and other immutable assets) for a long time. Don't cache HTML and
  data files with the same rule, so a deploy is visible immediately.
- Redirects are written as `<meta http-equiv="refresh">` pages. Client navigation reads the `redirect`
  field from the data file.
- `prerender = false` pages, pages with `revalidate`, API routes and form `actions` are not available.
- Server elements rendered on demand are not available. Only the HTML collected in `__elements.json`
  during prerendering is available.

Static hosting ignores the query when serving a file. If a page `load` reads `url.searchParams`, it needs
a server. `gemkit start` handles this by rendering requests with a query instead of using the prerendered
file.

A page without a server module is rendered from the data embedded in the document on first load and
from local data on client navigation, so it works fully on a static host.

## Single-page apps

When the root layout exports [`ssr = false`](./010-rendering.md#client-only-rendering), the build writes
`dist/web/200.html`, which works for every path and is rendered on the client:
- Surge and similar hosts use `200.html` automatically. `404.html` has the same content, so hosts like
  GitHub Pages also show the page (with status 404).
- On Netlify add `/* /200.html 200` to `public/_redirects` (copied to `dist/web` by the build). With Cloudflare
  `"not_found_handling": "single-page-application"`, `index.html` is used, which is the prerendered home page.
- A WebView such as Tauri can load the deployed URL, or use `dist/web` as its frontend directory (the
  entry is the prerendered `index.html`).

Server `load` for paths that aren't prerendered, `actions`, API routes and server elements still need a server. In a single-page app every server element is rendered on demand.

## Partially client-only apps

When a page or layout other than the root layout exports `ssr = false`, its dynamic paths (e.g. `/room/[id]`)
usually aren't prerendered. The build writes a shell page `dist/web/200.html` that has only the HTML template
and an empty outlet. Every route is rendered on the client, so it works for any path. Rewrite those paths to it:
- On Netlify or Cloudflare Pages, add `/room/* /200.html 200` to `public/_redirects`.
- Only rewrite client-only paths, not `/*`. Otherwise missing paths return status 200 instead of `404.html`.
