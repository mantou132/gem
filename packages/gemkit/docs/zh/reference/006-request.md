# 请求与 Cookie

使用[请求钩子](../guide/007-request.md#请求钩子)在一次请求中共享数据。
`getRequestEvent`、`redirect`、`error` 和 `notFound` 会自动导入。
错误类和类型从 `@mantou/gemkit` 导入。

## ServerContext

```ts
interface ServerContext<P extends Params = Params> extends RequestEvent {
  params: P;
}
```

## RequestEvent

| 字段         | 类型                                        | 说明                                                                      |
| ------------ | ------------------------------------------- | ------------------------------------------------------------------------- |
| `url`        | `URL`                                       | 页面的 URL，包含语言前缀。                                                |
| `path`       | `string`                                    | 不包含语言前缀的页面路径，和路由匹配的路径一致。                          |
| `request`    | `Request`                                   | 当前请求，预渲染时不可用。                                                |
| `cookies`    | `Cookies`                                   | 请求的 cookie，预渲染时不可用。                                           |
| `locals`     | `Locals`                                    | 同一个请求中服务端代码共享的数据。                                        |
| `platform`   | `Platform \| undefined`                     | 部署平台的 `{ env, ctx }`，构建时预渲染时没有。                           |
| `setHeaders` | `(headers: Record<string, string>) => void` | 设置响应头，不能设置 cookie，见[响应头](../guide/007-request.md#响应头)。 |

## Handle

```ts
type Handle = (
  event: RequestEvent,
  resolve: () => Promise<Response>,
) => Response | Promise<Response>;
```

`src/app.server.ts` 导出的 `handle` 的类型。`resolve()` 生成 Gemkit 的响应，见[请求钩子](../guide/007-request.md#请求钩子)。

## getRequestEvent

```ts
getRequestEvent(): RequestEvent;
```

返回当前服务端请求的事件。在请求之外调用（例如模块求值时、响应结束之后）会抛出错误。
它属于单个请求，不能保存到模块级变量中。

## Cookies

```ts
interface Cookies {
  get(name: string): string | undefined;
  set(name: string, value: string, options?: CookieOptions): void;
  delete(name: string, options?: Pick<CookieOptions, 'path' | 'domain'>): void;
}
```

`set` 和 `delete` 会在响应中添加 `Set-Cookie`。同一个请求中，之后 `get` 可以读取新值。

## CookieOptions

| 选项       | 类型                          | 默认值            |
| ---------- | ----------------------------- | ----------------- |
| `path`     | `string`                      | `'/'`             |
| `domain`   | `string`                      |                   |
| `maxAge`   | `number`，单位秒              |                   |
| `expires`  | `Date`                        |                   |
| `httpOnly` | `boolean`                     | `true`            |
| `secure`   | `boolean`                     | HTTPS 时为 `true` |
| `sameSite` | `'Strict' \| 'Lax' \| 'None'` | `'Lax'`           |

## Locals

```ts
interface Locals {}
```

由应用扩展的空接口。在 `handle` 中写入，在 `load`、`actions`、API 路由和服务端元素中读取。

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

部署平台的环境和上下文，见[平台](../guide/007-request.md#平台)。`PlatformEnv` 是空接口，
和 `PlatformContext` 一样可以用 `declare module` 扩展。

## redirect

```ts
redirect(status: 301 | 302 | 303 | 307 | 308, location: string): never;
```

抛出跳转。`/` 开头的 `location` 不包含语言前缀，跳转到当前语言的页面，其他地址（例如完整的 URL）不变。
可以在 `handle`、`load`、`actions` 和 API 路由中使用。API 路由没有语言，`$gemkit/api` 调用时跳转到当前页面的语言。

## error

```ts
error(status: number, message?: string): never;
```

抛出错误，使用给定的状态码渲染错误页面。

## notFound

```ts
notFound(): never;
```

等同于 `error(404, 'Not Found')`。

## HttpError

```ts
class HttpError extends Error {
  status: number;
  message: string;
  issues?: readonly SchemaIssue[];
}
```

`error()` 抛出的错误，也是 `$gemkit/api` 在响应不成功时抛出的错误。`issues` 是 schema 校验的问题。

## RedirectError

```ts
class RedirectError extends Error {
  location: string;
}
```

`$gemkit/api` 的请求在服务端跳转时，客户端导航到 `location`，页面渲染后调用以它 reject。`await` 之后的代码不再执行，
`finally` 仍然执行。用 `instanceof` 和其他错误区分，见 [API 路由](../guide/006-api-routes.md)。
