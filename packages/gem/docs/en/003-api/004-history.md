# History

Gem exports a `history` object for app navigation on top of the [History API](https://developer.mozilla.org/en-US/docs/Web/API/History).

## Properties and methods

| name                            | kind     | description                                                                                  |
| ------------------------------- | -------- | -------------------------------------------------------------------------------------------- |
| `store`                         | property | Store containing the current history entry state                                             |
| `currentKey`                    | property | Key of the current history entry                                                             |
| `basePath`                      | property | Read or set the app base path; configure it during app initialization                        |
| `getParams()`                   | method   | Get the current entry's `path`, `query`, `hash`, and other parameters                        |
| `updateParams(params)`          | method   | Update the current entry's `title` without changing the URL; use `replace` to change the URL |
| `push(params)`                  | method   | Add a history entry                                                                          |
| `pushIgnoreCloseHandle(params)` | method   | Close and replace an existing modal-like entry; otherwise, add an entry                      |
| `replace(params)`               | method   | Replace the current history entry                                                            |
| `back()` / `forward()`          | method   | Navigate to the previous or next history entry                                               |

The `params` argument uses `UpdateHistoryParams`, including `path`, `query`, `hash`, `title`, `data`, and optional modal handlers (`open`, `close`, and `shouldClose`).

## Events

`beforechange` fires before Gem switches the current history entry. Its `CustomEvent.detail` is a
`HistoryNavigationType`: `push`, `replace`, or `traverse` (back/forward). Both Gem and native History API calls
report their navigation type. At this point `history.currentKey` still refers to the entry being left.

## Related exports

| name            | description                         |
| --------------- | ----------------------------------- |
| `titleStore`    | Store for the document title        |
| `basePathStore` | Store containing `history.basePath` |

## Path conversion

Import these APIs from `@mantou/gem`.
- `setPathTransform(transform: PathTransform)` registers a pair of path converters. Each SSR request has its own transform.
- `getUrlBarPath(path)` calls `encode` and then prepends `history.basePath`.
- `getInternalPath(pathname)` removes `history.basePath` before calling `decode`.

For example, if the app is deployed under `/docs` and the transform adds `/ja` for Japanese pages,
the app path `/about` maps to `/docs/ja/about` in the address bar. Pass the query and fragment separately.
