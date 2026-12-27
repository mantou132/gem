export const DATA_SCRIPT_ID = 'gemkit-data';
export const DATA_FILE = '__data.json';
/** Prerendered HTML for server-only elements used during client navigation. */
export const ELEMENTS_FILE = '__elements.json';
/** Render server-only elements (POST), to be used when there are no prerendered elements, e.g., elements appearing after interaction. */
export const ELEMENT_PATH = '/__gemkit_element';
/** Server-only elements and `$gemkit/api` response headers. The redirect URL passed to the `handle` or handler function, which the client then navigates to. */
export const REDIRECT_HEADER = 'x-gemkit-redirect';
/** The request headers for `$gemkit/api`, on redirect, return `REDIRECT_HEADER` instead of a 3xx response (fetch automatically follows). */
export const CLIENT_HEADER = 'x-gemkit-client';
export const HTML_TYPE = 'text/html; charset=utf-8';
/** When CDN caches ISR pages, upon expiration, it may return up to one year of stale content, while simultaneously re-rendering in the background. */
export const CDN_STALE_SECONDS = 60 * 60 * 24 * 365;

/** The handler function name for API routes, which is also the method used in `$gemkit/api` to send requests */
export const REQUEST_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

/**
 * `$gemkit/api` cannot be used as a static path part: the request method would be interpreted as sending the request, and `then` would cause `await` to treat it as a Promise.
 * Their API routes are not in `apis`. Use `fetch` request
 */
export const RESERVED_API_SEGMENTS: ReadonlySet<string> = new Set(['then', ...REQUEST_METHODS]);

/** The action name of the form submission, `login` in `?/login` */
export function getActionName(searchParams: URLSearchParams) {
  return [...searchParams.keys()].find((key) => key.startsWith('/'))?.slice(1);
}

/** Remove the action name from query parameters. The URL after form submission and the URL for page rendering. */
export function removeActionName(searchParams: URLSearchParams) {
  const params = new URLSearchParams(searchParams);
  const name = getActionName(params);
  if (name !== undefined) params.delete(`/${name}`);
  const search = String(params);
  return search && `?${search}`;
}

/** Page path corresponds to the data file path */
export function getDataPath(path: string, file = DATA_FILE) {
  return `${path === '/' ? '' : path}/${file}`;
}

/** The static hosting service appends a trailing `/` to the directory, causing route mismatches when the trailing `/` is not matched. */
export function trimTrailingSlash(path: string) {
  return path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
}

/** Escape HTML text and double-quote attribute values */
export const escapeHtml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
