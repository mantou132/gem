// Navigation and error handling, used in `load`, `actions`, `handle`, and API routes.

import { getUrlBarPath } from '@mantou/gem';

import type { SchemaIssue } from './types';

export class Redirect {
  constructor(
    public status: number,
    public location: string,
  ) {}
}

/**
 * Paths starting with `/` are prefixed with the target route, similar to `history.push`. All other URLs (e.g., full URLs) remain unchanged.
 * API routes have no language. Prepend the current page's prefix to `$gemkit/api` on the client side.
 */
export function localizeLocation(location: string) {
  if (!location.startsWith('/') || location.startsWith('//')) return location;
  const [path] = location.split(/[?#]/, 1);
  const target = getUrlBarPath(path);
  return (path === '/' && target !== '/' ? target.replace(/\/$/, '') : target) + location.slice(path.length);
}

/**
 * Redirect to `location` in `handle`, `load`, `actions`, or API routes. Application path starting with `/` does not include the language prefix.
 * Like `path`, redirect to the current language's page, using the full URL for other languages.
 *
 * Redirects to 303 on form submission. Clients navigate via `$gemkit/api` call.
 */
export function redirect(status: 301 | 302 | 303 | 307 | 308, location: string): never {
  throw new Redirect(status, localizeLocation(location));
}

/** The return value of `fail` indicates the action did not succeed, such as a form validation failure. */
export class ActionFailure<T = undefined> {
  constructor(
    public status: number,
    public data: T,
  ) {}
}

/**
 * Return in `actions` indicating the action failed (e.g., form validation error), with `status` as a 4xx HTTP status code and `data` must be JSON.
 *
 * Native form submission does not redirect. It uses `status` to render the current page, and `actionStore` holds the submission result, so errors are displayed even without JavaScript.
 * On submission, do not reload data. The result is `{ type: 'failure', status, data }`
 *
 * @example
 * ```ts
 * export const actions = {
 *   login: async ({ request }) => {
 *     const form = await request.formData();
 *     if (!form.get('name')) return fail(400, { error: 'required' });
 *   },
 * };
 * ```
 */
export function fail(status: number): ActionFailure;
export function fail<T>(status: number, data: T): ActionFailure<T>;
export function fail<T>(status: number, data?: T) {
  return new ActionFailure(status, data);
}

/**
 * Requests to `$gemkit/api` redirect on the server side (e.g., due to no login), and the client navigates to `location`. After page rendering, a reject occurs when this error is triggered.
 * So code after `await` is not executed; `finally` still runs, for example to end the loading state. Use `instanceof` and other error types to distinguish errors.
 *
 * @example
 * ```ts
 * try {
 *   await apis.api.likes(slug).POST({ count: 1 });
 * } catch (err) {
 *   if (!(err instanceof RedirectError)) Toast.open('error', String(err));
 * } finally {
 *   this.#state({ loading: false });
 * }
 * ```
 */
export class RedirectError extends Error {
  name = 'RedirectError';

  constructor(public location: string) {
    super(`gemkit: redirected to \`${location}\``);
  }
}

/** The data in the `_error` error page, and API route error responses, where `issues` indicate schema validation errors. */
export interface ErrorData {
  status: number;
  message: string;
  issues?: readonly SchemaIssue[];
}

export class HttpError extends Error implements ErrorData {
  name = 'HttpError';

  constructor(
    public status: number,
    message: string,
    public issues?: readonly SchemaIssue[],
  ) {
    super(message);
  }
}

/** Failed route, error page rendered at its location, `tag` is its tag name */
export type RouteError = ErrorData & { tag: string };

/**
 * Throwing errors in `handle`, `load`, `actions`, or API routes renders the error page (`_error`) with the same URL, and API routes return JSON errors.
 *
 * When an error occurs in `load`, the error page is rendered at the current page or layout level, while the upper-level layout is preserved.
 */
export function error(status: number, message = ''): never {
  throw new HttpError(status, message);
}

/** The route parameters do not correspond to existing content, such as a non-existent article, equivalent to `error(404, 'Not Found')` */
export function notFound(): never {
  error(404, 'Not Found');
}
