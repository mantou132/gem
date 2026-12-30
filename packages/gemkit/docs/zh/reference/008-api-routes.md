# API 路由

没有同名页面的 `*.server.ts` 文件可以导出 `GET`、`POST`、`PUT`、`PATCH` 和 `DELETE` 处理函数。
`endpoint` 会自动导入，`json` 需要从 `@mantou/gemkit` 导入。
见 [API 路由](../guide/006-api-routes.md)和[生成的客户端](./011-generated.md#$gemkit/api)。

## RequestHandler

```ts
type RequestMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type RequestHandler<P extends Params = Params> = (ctx: ServerContext<P>, input?: any) => unknown;
```

处理函数接收[服务端上下文](./006-request.md#servercontext)和请求参数。
`GET` 和 `DELETE` 的参数来自查询字符串，其他方法的参数来自 JSON 请求体。
用 `satisfies` 和生成的 `Handler` 类型检查处理函数，客户端就能推导出返回值类型。

```ts
// src/pages/api/posts/[slug].server.ts
import type { Handler } from './[slug].$types';

export const GET = (({ params }) => ({ slug: params.slug })) satisfies Handler;
```

## endpoint

```ts
endpoint(schema: StandardSchemaV1, handler: (ctx: ServerContext<P>, input: Output) => R): RequestHandler;
```

用 [Standard Schema](https://standardschema.dev) 校验并转换输入。校验失败时响应 `400`，
可以从 [`HttpError.issues`](./006-request.md#httperror) 读取错误详情。

## EndpointInput

`EndpointInput<I, O>` 表示生成的客户端接受的参数类型。它使用 schema 的输入类型 `I`，因此可以省略有默认值的字段。
输入类型为 `unknown` 的字段使用 `O` 中对应的输出类型。见[校验输入](../guide/006-api-routes.md#校验输入)。

## json

```ts
json<T>(data: T, init?: ResponseInit): JSONResponse<T>;
```

设置 [JSON 响应](../guide/006-api-routes.md#响应)的状态码或响应头，同时为生成的客户端保留数据类型。

```ts
import { json } from '@mantou/gemkit';

export const POST = () => json({ id: 1 }, { status: 201 });
```

## JSONResponse

`JSONResponse<T>` 在 `Response` 上保留了数据类型 `T`。
处理函数返回 `json(data)` 时，客户端推导出的结果类型是 [`Jsonify<T>`](./012-utilities.md#jsonify)。
