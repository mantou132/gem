import { CLIENT_HEADER, REDIRECT_HEADER, REQUEST_METHODS } from './constants';
import { HttpError, localizeLocation, RedirectError } from './error';
import { navigate } from './navigation';
import type { JSONResponse, Jsonify, RequestMethod } from './types';

const METHODS = new Set<string>(REQUEST_METHODS satisfies readonly RequestMethod[]);
// No request body. Parameters are passed as query parameters.
const QUERY_METHODS = new Set<string>(['GET', 'DELETE'] satisfies RequestMethod[]);

/** The input for `GET` and `DELETE` is passed as query parameters and must be simple values. Fields with a value of `undefined` are not sent. */
type QueryInput = Record<string, string | number | boolean | undefined>;

/** Input for query parameters cannot represent fields (e.g., arrays, objects) with type `never`. */
type QueryArgs<A extends unknown[]> = { [I in keyof A]: A[I] & QueryInput };

/**
 * API route handler function call signature on the client side, with the second parameter being the input, see `EndpointResult` for results.
 * `M` is the request method
 */
type Endpoint<F, M extends RequestMethod = RequestMethod> = F extends (ctx: any, ...args: infer A) => infer R
  ? (...args: M extends 'GET' | 'DELETE' ? QueryArgs<A> : A) => Promise<EndpointResult<Awaited<R>>>
  : never;

/**
 * The type of the return value of the handler on the client side: the type after converting to JSON, the response of `json()` is the data.
 * Other `Response` returns the original response. Returns `null` when no value is returned.
 */
type EndpointResult<R> =
  R extends JSONResponse<infer T>
    ? Jsonify<T>
    : R extends Response
      ? Response
      : // biome-ignore lint/suspicious/noConfusingVoidType: A handler function without a return value returns `void` and cannot be assigned to `undefined`.
        R extends undefined | void
        ? null
        : Jsonify<R>;

/** Exported request methods from the API route module */
export type EndpointMethods<M> = { [K in keyof M & RequestMethod]: Endpoint<M[K], K> };

function toSearch(input: QueryInput) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const search = String(params);
  return search && `?${search}`;
}

async function request(method: string, segments: string[], input?: Record<string, any>) {
  const query = QUERY_METHODS.has(method);
  const search = query && input ? toSearch(input) : '';
  const res = await fetch(
    `/${segments.join('/')}${search}`,
    query || input === undefined
      ? { method, headers: { [CLIENT_HEADER]: '1' } }
      : { method, headers: { 'content-type': 'application/json', [CLIENT_HEADER]: '1' }, body: JSON.stringify(input) },
  );
  // A redirect from `handle` or a handler may follow a change in authentication or other data.
  // Reject after rendering to skip the code following `await` while still running cleanup in `finally`.
  // API routes have no language. App path navigation redirects to the current page's language. When navigating to another website or language, the page unmounts; `navigate` does not resolve.
  const redirectTo = res.headers.get(REDIRECT_HEADER);
  if (redirectTo) {
    const location = localizeLocation(redirectTo);
    await navigate(location, { invalidate: true });
    throw new RedirectError(location);
  }
  const isJSON = res.headers.get('content-type')?.includes('application/json');
  if (!res.ok) {
    const { status, message, issues } = isJSON ? await res.json() : { status: res.status, message: res.statusText };
    throw new HttpError(status, message, issues);
  }
  return isJSON ? res.json() : res;
}

/**
 * Call API route by path, where properties are static path segments, calls are dynamic parameters, and the last is the request method, for example
 * `apis.api.likes(slug).POST({ count: 1 })` requests `POST /api/likes/<slug>`
 */
export function createApi(segments: string[] = []): any {
  return new Proxy(() => {}, {
    get: (_, key) => {
      // Not a thenable, to avoid being treated as a Promise by `await`; API routes with `then` are not included in `apis`, see `RESERVED_API_SEGMENTS`.
      if (typeof key !== 'string' || key === 'then') return;
      if (METHODS.has(key)) return (input?: Record<string, any>) => request(key, segments, input);
      return createApi([...segments, key]);
    },
    // The remaining parameters (`[...path]`) can pass multiple values.
    apply: (_, __, values: string[]) => createApi([...segments, ...values.map(encodeURIComponent)]),
  });
}
