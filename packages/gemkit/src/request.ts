// Server-side request state and rendering data. Client-side also calls some of these functions, with internal checks for server environment—code used only on the server must be removed during client build.

import { history } from '@mantou/gem';
import { isolate, isServer } from '@mantou/gem/lib/server';

import { type ActionFailure, type ErrorData, fail, HttpError, Redirect, type RouteError } from './error';
import type { Params } from './page';
import type {
  AppClientModule,
  AppServerModule,
  Cookies,
  JSONResponse,
  Locals,
  Platform,
  RequestEvent,
  RouteData,
  SchemaIssue,
  ServerContext,
  ServerModules,
  StandardSchemaV1,
} from './types';

type SchemaOutput<S extends StandardSchemaV1> = NonNullable<S['~standard']['types']>['output'];

type SchemaInput<S extends StandardSchemaV1> = NonNullable<S['~standard']['types']>['input'];

/**
 * Type of value passed by client; `I` is the input schema type, `O` is the output type: uses input type (optional fields with defaults)
 * Before `transform`, fields with input type `unknown` (e.g. `z.coerce.number()`) use the output type, retaining type hints.
 */
export type EndpointInput<I, O> = unknown extends I
  ? O
  : I extends object
    ? O extends object
      ? { [K in keyof I]: K extends keyof O ? EndpointInput<I[K], O[K]> : I[K] }
      : I
    : I;

/** Handle function input parameters, which may be omitted when `undefined` (e.g., when the entire object has a default value). */
type EndpointArgs<
  S extends StandardSchemaV1,
  In = EndpointInput<SchemaInput<S>, SchemaOutput<S>>,
> = undefined extends In ? [input?: In] : [input: In];

/**
 * Use the schema validation API route input, returning `400` on failure, with validation errors in the `issues` field.
 *
 * All query parameter values are strings. Use schema-based coercion when type conversion is needed, e.g. `z.coerce.number()`.
 * The parameter type of `$gemkit/api` is the input type of schema (see `EndpointInput`), for example, fields with default values can be omitted.
 *
 * @example
 * ```ts
 * export const POST = endpoint(z.object({ count: z.coerce.number() }), ({ params }, { count }) => addLikes(params.slug, count));
 * ```
 */
export function endpoint<S extends StandardSchemaV1, P extends Params, R>(
  schema: S,
  handler: (ctx: ServerContext<P>, input: SchemaOutput<S>) => R,
) {
  return async (ctx: ServerContext<P>, ...[input]: EndpointArgs<S>) => {
    // When request body is present, parse only JSON. For other types (e.g., form), return `undefined`. Instead of throwing schema-related errors, reveal the actual cause.
    const type = input === undefined && ctx.request.headers.get('content-type');
    if (type && !type.includes('application/json')) {
      throw new HttpError(415, `Unsupported Media Type: expected \`application/json\`, got \`${type}\``);
    }
    const result = await schema['~standard'].validate(input);
    if (result.issues) throw new HttpError(400, 'Invalid input', result.issues);
    return handler(ctx, result.value as SchemaOutput<S>);
  };
}

/**
 * Convert form data to object: fields with the same name (e.g., checkboxes) become arrays; `name[]` always becomes an array (field name excluding `[]`).
 * Is an array even when exactly one is selected. Other fields are strings or `File`.
 */
export function formDataToObject(form: FormData) {
  const result: Record<string, FormDataEntryValue | FormDataEntryValue[]> = {};
  for (const key of new Set(form.keys())) {
    const values = form.getAll(key);
    if (key.endsWith('[]')) result[key.slice(0, -2)] = values;
    else result[key] = values.length > 1 ? values : values[0];
  }
  return result;
}

/**
 * Validate form action input using schema (convert `request.formData()` to object as in `formDataToObject`).
 * Returns `fail(400, { issues })` on failure and displays it on the page even without JavaScript.
 *
 * All form values are strings. Use schema-based coercion when type conversion is needed, e.g. `z.coerce.number()`
 *
 * @example
 * ```ts
 * export const actions = {
 *   sign: action(z.object({ name: z.string().min(1) }), ({ cookies }, { name }) => cookies.set('name', name)),
 * } satisfies Actions;
 * ```
 */
export function action<S extends StandardSchemaV1, P extends Params, R>(
  schema: S,
  handler: (ctx: ServerContext<P>, input: SchemaOutput<S>) => R,
) {
  return async (ctx: ServerContext<P>): Promise<Awaited<R> | ActionFailure<{ issues: readonly SchemaIssue[] }>> => {
    const result = await schema['~standard'].validate(formDataToObject(await ctx.request.formData()));
    if (result.issues) return fail(400, { issues: result.issues });
    return await handler(ctx, result.value as SchemaOutput<S>);
  };
}

/**
 * API route returns JSON and sets status code or response headers, similar to `Response.json`, but the result from `$gemkit/api` still retains typing.
 *
 * @example
 * ```ts
 * export const POST = endpoint(Post, (_, post) => json(createPost(post), { status: 201 }));
 * ```
 */
export function json<T>(data: T, init?: ResponseInit) {
  return Response.json(toJSONValue(data), init) as JSONResponse<T>;
}

// Service module corresponding to page and layout tag names on the server side
let serverModules: ServerModules = {};

export function setServerModules(modules: ServerModules) {
  serverModules = modules;
}

export function getServerModule(tag: string) {
  return serverModules[tag]?.();
}

const logError = (err: unknown) => console.error(err);

let errorHandler: NonNullable<AppServerModule['handleError']> = logError;

export function setErrorHandler(handler: AppServerModule['handleError']) {
  errorHandler = handler || logError;
}

let clientErrorHandler: NonNullable<AppClientModule['handleError']> = logError;

export function setClientErrorHandler(handler: AppClientModule['handleError']) {
  clientErrorHandler = handler || logError;
}

/** Current request status, each request has its own value */
export const requestState = isolate<{
  /** No prerendering during the process */
  request?: Request;
  cookies?: Cookies;
  /** No prerendering during build time */
  platform?: Platform;
  /** Set the page's URL and path without language prefix before executing `handle`. */
  url?: URL;
  path?: string;
  locals?: Locals;
  /** Stop emitting content when `load` redirects. */
  redirect?: Redirect;
  /** Failed route: sets status code in `handle` on error, before rendering, used in response */
  error?: RouteError;
  /** The response varies by user based on `request` or `cookies` and cannot be shared cached. */
  personal?: boolean;
  /** `cookies` set of `Set-Cookie` */
  setCookies?: string[];
  /** `setHeaders` the response headers set */
  headers?: Headers;
  /** Render the shell page; all routes are client-rendered, and routes with `ssr = false` serve as fallback pages for static hosting. */
  shell?: boolean;
}>({});

/**
 * During server-side rendering, data for the page and layout is rendered and output to the page. During hydration, it is directly used. Each request has independent values.
 *
 * Without using store, avoid being treated as a store that requires synchronization.
 */
export const ssrData = isolate<{
  /** `error` is the route for errors */
  current?: { path: string; data: RouteData; error?: RouteError };
  /** Page data and title are finalized. Proceed with document output. */
  ready?: boolean;
}>({});

/**
 * Record layout or page data during server-side rendering, return data converted to JSON values, `isJSON` indicates it has been converted.
 * Client returns directly
 */
export function setSSRData(path: string, tag: string, data: unknown, isJSON = false) {
  if (!isServer) return data;
  const json = isJSON ? data : toJSONValue(data);
  ssrData.current ||= { path, data: {} };
  ssrData.current.data[tag] = json;
  return json;
}

/** The page data and title are determined during server-side rendering and can now begin outputting the document. */
export function setSSRReady() {
  if (isServer) ssrData.ready = true;
}

/** Error in route during server-side rendering, respond with the corresponding status code. During hydration, directly render the error page. */
export function setSSRError(path: string, err: RouteError) {
  if (!isServer) return;
  requestState.error ||= err;
  ssrData.current ||= { path, data: {} };
  ssrData.current.error ||= err;
}

/**
 * Convert to error page data. Unexpected error status code 500, hide error details in production environment.
 * Pass to `src/app.server.ts` or `src/app.client.ts`'s `handleError`, thrown during SSR to prevent serving error pages as rendered output.
 */
export function toErrorData(err: unknown): ErrorData {
  if (err instanceof HttpError) {
    const { status, message, issues } = err;
    return issues ? { status, message, issues } : { status, message };
  }
  if (isServer) {
    if (!requestState.request) throw err;
    errorHandler(err, getRequestEvent());
  } else {
    clientErrorHandler(err, { url: new URL(location.href), path: history.getParams().path });
  }
  const message = process.env.NODE_ENV === 'production' ? 'Internal Error' : String((err as Error)?.message ?? err);
  return { status: 500, message };
}

/** Convert to failed route; `Redirect` is not an error, throw directly. */
export function toRouteError(tag: string, err: unknown): RouteError {
  if (err instanceof Redirect) throw err;
  return { tag, ...toErrorData(err) };
}

/** Convert to JSON value to ensure the data received by the client matches that on the server. */
export function toJSONValue(value: unknown) {
  const json = JSON.stringify(value);
  return json === undefined ? null : JSON.parse(json);
}

/**
 * The current request's `RequestEvent`, `url`, and `path` are set before the `handle` function is executed.
 * `hint` is an error message retrieved from `request` and `cookies` during prerendering; `extra` is an additional field.
 */
function createRequestEvent<T extends object>(hint: string, extra: T): RequestEvent & T {
  const { url, path, locals } = requestState;
  if (!url) throw new Error('gemkit: `getRequestEvent` can only be called in a server request');
  const get = <K extends 'request' | 'cookies'>(key: K) => {
    // Marked during prerendering, `handle` reads without prerendering
    requestState.personal = true;
    const value = requestState[key];
    if (!value) throw new Error(`gemkit: \`${key}\` is not available when prerendering, ${hint}`);
    return value as NonNullable<(typeof requestState)[K]>;
  };
  return {
    ...extra,
    url,
    path: path!,
    locals: locals!,
    platform: requestState.platform,
    get request() {
      return get('request');
    },
    get cookies() {
      return get('cookies');
    },
    setHeaders: (headers) => {
      for (const [name, value] of Object.entries(headers)) {
        if (name.toLowerCase() === 'set-cookie') throw new Error('gemkit: use `cookies.set` to set cookies');
        requestState.headers!.set(name, value);
      }
    },
  };
}

/** Parameters for the `load`, `actions`, and API route handler functions in the server module */
export function createServerContext(tag: string, params: Params): ServerContext {
  return createRequestEvent(`export \`prerender = false\` (${tag})`, { params });
}

/**
 * Current request, the parameters of `handle` in `src/app.server.ts`, allow server-only elements to read the request, cookies, and `locals`.
 * Can only be called in server-side requests.
 */
export function getRequestEvent() {
  return createRequestEvent('export `prerender = false`', {});
}

/** Execute the `load` of the server-side module, record the transition in `requestState`, and render with this error as the end. */
export async function runServerLoad(tag: string, params: Params) {
  const mod = await getServerModule(tag);
  try {
    return toJSONValue(await mod?.load?.(createServerContext(tag, params)));
  } catch (err) {
    if (err instanceof Redirect) requestState.redirect ||= err;
    throw err;
  }
}

let revalidateHandler: ((pathname: string) => unknown) | undefined;

/** `gemkit start` configuration, clear ISR cache */
export function setRevalidateHandler(handler: typeof revalidateHandler) {
  revalidateHandler = handler;
}

/**
 * Clear the ISR cache on the server side for `revalidate`, triggering a re-render on the next request, where `pathname` includes the language prefix.
 * For example, when called in a webhook or an API route that modifies data. No caching during development or static hosting.
 */
export async function revalidatePath(pathname: string) {
  await revalidateHandler?.(pathname);
}
