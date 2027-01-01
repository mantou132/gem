# Layouts

A layout wraps the pages in its directory and in nested directories. It is a Gem element marked with
`@layout`, and it renders `<gemkit-outlet>` where the child route appears.

```
src/pages/
  _layout.ts           root layout
  index.ts             /
  blog/
    _layout.ts         wraps /blog, /blog/hello, ...
    index.ts           /blog
    [slug].ts          /blog/:slug
```

## Define a layout

```ts
// src/pages/blog/_layout.ts
@layout()
export default class extends GemElement {
  @template()
  #content = () =>
    html`
      <aside>Categories</aside>
      <article><gemkit-outlet></gemkit-outlet></article>
    `;
}
```

The root layout is `src/pages/_layout.ts`. It wraps every page, including the error page. A layout has no
URL of its own; it is matched by the directory it is in.

Nested layouts are kept when navigating between pages under the same layout. The root layout stays for
client-side navigation, and a nested layout stays while its params don't change.
This is useful for sidebars, tabs and other UI that should not be recreated on every navigation.

## Layout data

A layout can load data like a page:

```ts
// src/pages/blog/_layout.ts
@layout({
  load: () => fetch('/api/categories').then((res) => res.json()),
})
export default class extends GemElement {
  @property data?: { name: string }[];

  @template()
  #content = () =>
    html`
      <aside>${this.data?.map(({ name }) => html`<a>${name}</a>`)}</aside>
      <article><gemkit-outlet></gemkit-outlet></article>
    `;
}
```

The context is the same as for pages, `{ params, data }`. `params` only contains the segments of the layout
directory, not the child route part. For example in `src/pages/users/[id]/_layout.ts`, `params` is
`{ id }` for any page under `/users/:id`.

The result is passed to the layout element as `data`. It can be a JSON value; the same rules as page
`load` apply.

When navigating between child routes, the layout data is reused as long as its params are unchanged.
After a form submission or `invalidate()` it is loaded again, because the request may have changed the state it depends
on, such as the current user.

A layout can also have a sibling `_layout.server.ts`, whose `load` result is passed to `load` as `data`, and
whose `actions` work for every page in the layout, see [Actions in layouts](./005-actions.md#actions-in-layouts).
The [request hook](../guide/007-request.md) should be used for authentication that must run for every
request, not a layout `load`: a layout `load` does not run for form actions and server elements, and on
client navigation it runs in parallel with the page `load`.

## Meta

Inner routes override matching `meta` keys. Each layer keeps its own [JSON-LD](./002-pages.md#json-ld) script.

```ts
@layout({
  meta: { 'og:site_name': 'My Site' },
  jsonLd: { '@context': 'https://schema.org', '@type': 'Organization', name: 'My Site' },
})
```

## Errors

When a page or layout `load` throws, the [error page](./001-routing.md#error-page) is rendered in place of
the failed route, and the outer layouts are kept. This means the navigation and footer of the layout are
still shown on a 404 page.

## Navigation progress

Client navigation loads the page module and data. `navigationStore.pending` tells whether it is loading,
so the root layout can show a progress bar:

```ts
// src/pages/_layout.ts
@layout()
@connectStore(navigationStore)
export default class extends GemElement {
  @template()
  #content = () => html`
    <progress v-if=${navigationStore.pending}></progress>
    <gemkit-outlet></gemkit-outlet>
  `;
}
```

Loading is fast when the data is cached, so consider delaying the progress bar to avoid flicker.

During navigation all matched layouts and the page load in parallel and are replaced together in the same
render once everything is loaded, so the previous layouts and page stay visible while loading. On errors the
error page is rendered at the outermost failed route.

### Current route

`history` updates as soon as navigation starts, so a layout rendering a sidebar or similar content from it is
out of sync with the previous page while loading. `routeStore` is the displayed route and updates together with
the layouts and page:

```ts
@layout()
@connectStore(routeStore)
export default class extends GemElement {
  @template()
  #content = () => html`
    <aside v-if=${routeStore.path !== '/'}>...</aside>
    <gemkit-outlet></gemkit-outlet>
  `;
}
```

## Root layout and `<gemkit-outlet>`

The root layout is optional. Without it, pages are rendered directly in the root outlet. With it, the
layout's template is rendered first, and `<gemkit-outlet>` renders the matched child layout or page.

Only render `<gemkit-outlet>` once in a layout. It finds the routes of its owning layout by looking at its
parent element.

### Scroll container and view transitions

After a page is rendered, `<gemkit-outlet>` immediately restores or resets the document's scroll position. When pages
scroll inside an element of the layout, specify it with `scrollContainer`. Outlets in inner layouts use the
outer one's when not specified:

```ts
@layout()
export default class extends GemElement {
  #mainRef = createRef<HTMLElement>();

  @template()
  #content = () => html`
    <main ${this.#mainRef}>
      <gemkit-outlet .scrollContainer=${() => this.#mainRef.value}></gemkit-outlet>
    </main>
  `;
}
```

With the `transition` attribute, a navigation that re-renders the content of that `<gemkit-outlet>` uses a
[view transition](https://developer.mozilla.org/docs/Web/API/View_Transition_API). Query-only navigations do not
start a page transition. There is only one
transition per navigation: the old view is the whole previous page and the new view is rendered after all
layouts and the page, including layout content rendered from `routeStore`. Use the CSS `view-transition-name`
to animate only some elements.
