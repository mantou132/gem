# Request and cookies

Use the [request hook](../guide/007-request.md#request-hook) to share data across a request.
Gemkit auto-imports `getRequestEvent`, `redirect`, `error` and `notFound`.
Import error classes and types from `@mantou/gemkit`.

## ServerContext

```ts
interface ServerContext<P extends Params = Params> extends RequestEvent {
  params: P;
}
```

## RequestEvent

| Field        | Type                                        | Description                                                                 |
| ------------ | ------------------------------------------- | --------------------------------------------------------------------------- |
| `url`        | `URL`                                       | The page URL, including the language prefix.                                |
| `path`       | `string`                                    | The page path without the language prefix, as matched by routes.            |
| `request`    | `Request`                                   | The current request. Not available when prerendering.                       |
| `cookies`    | `Cookies`                                   | Request cookies. Not available when prerendering.                           |
| `locals`     | `Locals`                                    | Per-request data shared by server code.                                     |
| `platform`   | `Platform \| undefined`                     | The platform `{ env, ctx }`, not available when prerendering at build time. |
| `setHeaders` | `(headers: Record<string, string>) => void` | Sets response headers, not cookies.                                         |

## Handle

```ts
type Handle = (
  event: RequestEvent,
  resolve: () => Promise<Response>,
) => Response | Promise<Response>;
```

The type of `handle` exported from `src/app.server.ts`. `resolve()` produces Gemkit's response, see
[Request hook](../guide/007-request.md#request-hook).

## getRequestEvent

```ts
getRequestEvent(): RequestEvent;
```

Returns the request event of the current server request. It throws outside a request, for example during
module evaluation or after the response has finished. It is scoped per request, so the result must not be
stored in a module-level variable.

## Cookies

```ts
interface Cookies {
  get(name: string): string | undefined;
  set(name: string, value: string, options?: CookieOptions): void;
  delete(name: string, options?: Pick<CookieOptions, 'path' | 'domain'>): void;
}
```

`set` and `delete` add a `Set-Cookie` header to the response. A later `get` in the same request sees the
new value.

## CookieOptions

| Option     | Type                          | Default         |
| ---------- | ----------------------------- | --------------- |
| `path`     | `string`                      | `'/'`           |
| `domain`   | `string`                      |                 |
| `maxAge`   | `number`, seconds             |                 |
| `expires`  | `Date`                        |                 |
| `httpOnly` | `boolean`                     | `true`          |
| `secure`   | `boolean`                     | `true` on HTTPS |
| `sameSite` | `'Strict' \| 'Lax' \| 'None'` | `'Lax'`         |

## Locals

```ts
interface Locals {}
```

An empty interface extended by the app. Populate it in `handle` and read it from `load`, `actions`, API
routes and server elements.

```ts
declare module '@mantou/gemkit' {
  interface Locals {
    user?: User;
  }
}
```

## Platform

```ts
interface Platform {
  env: PlatformEnv;
  ctx: PlatformContext;
}

interface PlatformContext {
  waitUntil(promise: Promise<unknown>): void;
}
```

The environment and context of the deployment platform, see [Platform](../guide/007-request.md#platform).
`PlatformEnv` is an empty interface; it and `PlatformContext` can be extended with `declare module`.

## redirect

```ts
redirect(status: 301 | 302 | 303 | 307 | 308, location: string): never;
```

Throws a redirect. A `location` starting with `/` has no language prefix and redirects within the current
language; other locations (such as full URLs) are used as is. It works in `handle`, `load`, `actions` and API
routes. API routes have no language, so a `$gemkit/api` call redirects within the language of the current page.

## error

```ts
error(status: number, message?: string): never;
```

Throws an error that renders the error page with the given status.

## notFound

```ts
notFound(): never;
```

Same as `error(404, 'Not Found')`.

## HttpError

```ts
class HttpError extends Error {
  status: number;
  message: string;
  issues?: readonly SchemaIssue[];
}
```

The error thrown by `error()`, and by `$gemkit/api` when the response is not OK. `issues` are the schema
validation issues.

## RedirectError

```ts
class RedirectError extends Error {
  location: string;
}
```

When a `$gemkit/api` request redirects on the server, the client navigates to `location` and the call rejects with
it after the page is rendered. Code after `await` doesn't run, but `finally` does. Tell it from other errors with
`instanceof`, see [API routes](../guide/006-api-routes.md).
