# API routes

A `*.server.ts` file without a matching page can export `GET`, `POST`, `PUT`, `PATCH` and `DELETE` handlers.
Gemkit auto-imports `endpoint`.
Import `json` from `@mantou/gemkit`.
See [API routes](../guide/006-api-routes.md) and the [generated client](./011-generated.md#$gemkit/api).

## RequestHandler

```ts
type RequestMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type RequestHandler<P extends Params = Params> = (ctx: ServerContext<P>, input?: any) => unknown;
```

A handler receives the [server context](./006-request.md#servercontext) and the request input.
Gemkit passes query parameters for `GET` and `DELETE` and a JSON body for other methods.
Use the generated `Handler` with `satisfies` to preserve the return type for the client.

```ts
// src/pages/api/posts/[slug].server.ts
import type { Handler } from './[slug].$types';

export const GET = (({ params }) => ({ slug: params.slug })) satisfies Handler;
```

## endpoint

```ts
endpoint(schema: StandardSchemaV1, handler: (ctx: ServerContext<P>, input: Output) => R): RequestHandler;
```

Validate and transform input with a [Standard Schema](https://standardschema.dev).
Validation errors produce a `400` response. Read the details from [`HttpError.issues`](./006-request.md#httperror).

## EndpointInput

`EndpointInput<I, O>` describes the argument the generated client accepts. It uses the schema input
type `I` so fields with defaults can be omitted. For fields typed as `unknown`, it uses the corresponding
output type from `O`. See [Validate input](../guide/006-api-routes.md#validate-input).

## json

```ts
json<T>(data: T, init?: ResponseInit): JSONResponse<T>;
```

Set the status or headers of a [JSON response](../guide/006-api-routes.md#responses) while keeping the payload type for the generated client.

```ts
import { json } from '@mantou/gemkit';

export const POST = () => json({ id: 1 }, { status: 201 });
```

## JSONResponse

`JSONResponse<T>` extends `Response` with the payload type `T`.
When a handler returns `json(data)`, the client infers [`Jsonify<T>`](./012-utilities.md#jsonify) for the resolved value.
