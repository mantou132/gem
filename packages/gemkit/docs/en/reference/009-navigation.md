# Navigation

Read the current route and pending state in a [layout](../guide/003-layouts.md#navigation-progress).
Gemkit auto-imports both stores and `invalidate`.

## routeStore

```ts
const routeStore: Store<{ path: string; query: QueryString; params: Params }>;
```

The displayed route. `path` has no language prefix, and `params` are the page's parameters (the error page's
when it is rendered). During navigation it updates only after all layouts and the page are loaded, in the same
render as them; during server rendering it is the requested route. Layouts render sidebars and similar content
from it instead of `history`, see [Layouts](../guide/003-layouts.md#current-route).

## navigationStore

```ts
const navigationStore: Store<{ pending: boolean }>;
```

Client navigation state. `pending` is `true` from when a layout or page starts loading until the page has
loaded (or the error page is rendered), including the reload after submitting a form and `invalidate()`.
Use it to show a progress bar, see [Layouts](../guide/003-layouts.md#navigation-progress).

## invalidate

```ts
invalidate(): Promise<void>;
```

Reloads the data of the current page and layouts without reloading the page; the page element is reused, for
example after a mutation through an API route. Prefetched results and the history cache are not used anymore.
It resolves after the page is rendered, and rejects when loading fails and there is no error page.
