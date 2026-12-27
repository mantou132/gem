// Types of request, deployment platform, server module, and data file

import type { RouteError } from './error';
import type { Params } from './page';

export interface CookieOptions {
  /** @default '/' */
  path?: string;
  domain?: string;
  /** second */
  maxAge?: number;
  expires?: Date;
  /** @default true */
  httpOnly?: boolean;
  /** Defaults to `true` in HTTPS requests */
  secure?: boolean;
  /** @default 'Lax' */
  sameSite?: 'Strict' | 'Lax' | 'None';
}

/** The requested cookie, `set` and `delete` will be appended to the response's `Set-Cookie`, and subsequent `get` operations will read the updated value. */
export interface Cookies {
  get: (name: string) => string | undefined;
  set: (name: string, value: string, options?: CookieOptions) => void;
  delete: (name: string, options?: Pick<CookieOptions, 'path' | 'domain'>) => void;
}

/**
 * The shared data in the current request is set in the `handle` function of `src/app.server.ts`, such as the current user.
 * Use `declare module '@mantou/gemkit'` to extend types
 */
// biome-ignore lint/suspicious/noEmptyInterface: Extended by the application
export interface Locals {}

/**
 * Environment variables and bindings for the deployment platform, such as Cloudflare's KV, D1, AI
 * Use `declare module '@mantou/gemkit'` to declare types
 */
// biome-ignore lint/suspicious/noEmptyInterface: Extended by the application
export interface PlatformEnv {}

/** Deployment platform request context, using `declare module '@mantou/gemkit'` to declare additional fields provided by the platform */
export interface PlatformContext {
  /** Continue executing background tasks after response. The serverless platform requires this to prevent background tasks from being terminated after the response is sent. */
  waitUntil(promise: Promise<unknown>): void;
}

/** The environment and context provided by the deployment platform */
export interface Platform {
  /** Cloudflare is Worker's `env`, other platforms use `process.env` */
  env: PlatformEnv;
  /** Cloudflare is `ExecutionContext`, Netlify is `Context`, Node.js and Vercel have only `waitUntil`. */
  ctx: PlatformContext;
}

export interface RequestEvent {
  /** The page's URL, including the language prefix */
  url: URL;
  /** The page path without the language prefix, matching the route path. Used for permission checks based on path. */
  path: string;
  /** Current request is not available during prerendering; the page and layout must export `prerender = false`. */
  request: Request;
  /** The current request's cookie is unavailable during prerendering, just like `request`. */
  cookies: Cookies;
  locals: Locals;
  /** Environment and context of the deployment platform, missing during build and prerendering */
  platform?: Platform;
  /**
   * Set response headers such as `Cache-Control` and `Content-Security-Policy`. Later values override earlier ones.
   * Cookie uses `cookies`. Like cookies, settings applied after the document stream begins are ignored, and prerendered files lack response headers.
   */
  setHeaders: (headers: Record<string, string>) => void;
}

/** The `actions` in the server-side module are an empty object if they do not exist. */
type ModuleActions<M> = M extends { actions: infer A } ? A : Record<never, never>;

/** Merge server-side module `actions` from outer to inner, with inner-layer actions overriding outer-layer ones, matching the order in which actions are looked up during submission. */
export type MergeActions<M extends unknown[], Result = Record<never, never>> = M extends [infer Head, ...infer Rest]
  ? MergeActions<Rest, Omit<Result, keyof ModuleActions<Head>> & ModuleActions<Head>>
  : Result;

declare const JSON_DATA: unique symbol;

/** The response returned by `json()` is of type `Jsonify<T>` for payloads of type `$gemkit/api`, rather than the original `Response`. */
export interface JSONResponse<T> extends Response {
  readonly [JSON_DATA]: T;
}

/** Values safely passable through `JSON.stringify` to the client (supports objects with a `toJSON` method, such as `Date`. Rejects functions, `bigint`, `symbol`, `Map`, `Set`, etc.) */
export type Serializable =
  | string
  | number
  | boolean
  | null
  | undefined
  | { toJSON(...args: any): unknown }
  | readonly Serializable[]
  | { readonly [key: string]: Serializable };

type NotJSON = undefined | symbol | ((...args: any) => any);

/**
 * The type after `JSON.stringify` and `JSON.parse`, which converts server data, action results, and other payloads to this type when sent to the client:
 * Values with `toJSON` (e.g., `Date`) use its return value. Object fields with `undefined`, functions, or `symbol` are omitted, and such array elements become `null`.
 */
export type Jsonify<T> = 0 extends 1 & T
  ? any
  : T extends { toJSON(...args: any): infer J }
    ? Jsonify<J>
    : T extends string | number | boolean | null
      ? T
      : T extends NotJSON
        ? never
        : T extends readonly (infer U)[]
          ? (U extends NotJSON ? null : Jsonify<U>)[]
          : T extends object
            ? { [K in keyof T as T[K] extends NotJSON ? never : K]: Jsonify<T[K]> }
            : never;

export interface ServerContext<P extends Params = Params> extends RequestEvent {
  params: P;
}

/**
 * Handle each request for Gemkit rendering: pages, page data, form submissions, API routes, and server-only elements.
 * `resolve()` generates Gemkit's response, returning the original or modified response. Alternatively, another response can be returned directly without calling `resolve()`.
 *
 * Before calling `resolve()`, `redirect` and `error` can be used, just as in `load`, to determine the response based on the request type.
 * For example, page rendering errors, or data files containing redirect URLs
 */
export type Handle = (event: RequestEvent, resolve: () => Promise<Response>) => Response | Promise<Response>;

/** The content exported from `src/app.server.ts` is executed only on the server side. */
export interface AppServerModule {
  /**
   * See `Handle`. Pass data using `locals`
   *
   * Also runs during prerendering; paths that read `request` or `cookies`, or redirect or error before `resolve()`, are not prerendered.
   */
  handle?: Handle;
  /**
   * Errors other than `error()` thrown in `handle`, `load`, `actions`, or API routes are logged or reported by default using `console.error`.
   * Page shows status code 500, error details are not displayed in production environment
   */
  handleError?: (error: unknown, event: RequestEvent) => unknown;
}

/** The content exported from `src/app.client.ts` is executed only in the client environment. */
export interface AppClientModule {
  /**
   * Non-error exceptions thrown during client navigation, such as `load`, loading page modules or data, are reported by default using `console.error`.
   * Gemkit catches these errors and renders error pages. They do not appear in the `window` `error` event.
   * `url` is the page's URL, `path` does not include the language prefix
   */
  handleError?: (error: unknown, event: Pick<RequestEvent, 'url' | 'path'>) => unknown;
}

/** The content exported from `*.server.ts` is executed only on the server side. */
export interface ServerModule {
  /** The return value must be a JSON value and can use `redirect` to navigate. */
  load?: (ctx: ServerContext<any>) => unknown;
  /** List of parameters used during dynamic route prerendering, valid only for pages; each language is called separately, with an empty string for `lang` when no multilingual support is present. */
  paths?: (ctx: { lang: string }) => Params[] | Promise<Params[]>;
  /** Not prerendered when `false`; effective for all pages within the layout when set. */
  prerender?: boolean;
  /**
   * When `false`, the server does not execute the page or layout module (replaced with an empty module at build time), and only outputs an empty outlet to be loaded and rendered by the client.
   * `load` is still executed on the server, with data output to the document. When set in a layout, it applies to all pages within that layout, while when set in the root layout, it applies to a single-page application.
   * Read at build time. Can only be set as `export const ssr = false`
   */
  ssr?: false;
  /** Do not generate language prefix. Inherit to child pages. Read during build time. */
  localePrefix?: false;
  /**
   * Seconds for Incremental Static Regeneration (ISR): On the first `gemkit start` request, render and cache. After expiration, return old content while re-rendering in the background.
   * The result of prerendering during build is also stored in the cache. When both layout and page are specified, use the smallest condition matching the prerendering condition.
   */
  revalidate?: number;
  /**
   * Handle form submission at `POST <page path>?/<name>`, returning only JSON values. Redirect is allowed.
   * Effective for all pages within the layout. Actions with the same name in pages or inner layouts override those in outer layouts.
   */
  actions?: Record<string, (ctx: ServerContext<any>) => unknown>;
}

export type ServerModules = Record<string, () => Promise<ServerModule>>;

export type RequestMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Returns a `Response`. Other values are returned as JSON response, supports `redirect` for redirection and `error` for error responses.
 * `input` is query parameters for `GET` and `DELETE`, otherwise JSON request body for other methods; `$gemkit/api` infers the call parameters based on its type.
 */
export type RequestHandler<P extends Params = Params> = (ctx: ServerContext<P>, input?: any) => unknown;

/**
 * API route: For `*.server.ts` files without a corresponding page module, export handlers by request method. Use `GET` for `HEAD` requests.
 *
 * @example
 * ```ts
 * // src/pages/api/likes/[slug].server.ts -> /api/likes/:slug
 * // `import type { ServerContext } from './[slug].$types'`
 * export const GET = ({ params }: ServerContext) => ({ likes: getLikes(params.slug) });
 * ```
 */
export type EndpointModule = Partial<Record<RequestMethod, RequestHandler<any>>>;

/** Standard Schema (https://standardschema.dev), with implementations by zod, valibot, arktype, and others */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) =>
      | { readonly value: Output; readonly issues?: undefined }
      | { readonly issues: readonly SchemaIssue[] }
      | Promise<{ readonly value: Output; readonly issues?: undefined } | { readonly issues: readonly SchemaIssue[] }>;
    readonly types?: { readonly input: Input; readonly output: Output };
  };
}

/** The validation failure issue; `path` is the path of the erroneous field. */
export interface SchemaIssue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[];
}

/** `rest` is the parameter name for `[...rest]` */
export type Endpoints = { pattern: string; rest?: string; load: () => Promise<EndpointModule> }[];

/** Page and layout data, with key as tag name */
export type RouteData = Record<string, unknown>;

/**
 * Content of the data file (`__data.json`), during navigation only `redirect` is valid; `error` is an error route.
 * `version` is the version of the client build that generated it. Not present during development.
 *
 * Response headers cannot be set during static hosting, so they are all included in the content.
 */
export type DataFile = (RouteDataFile | { redirect: string }) & { version?: string };

export type RouteDataFile = { data: RouteData; error?: RouteError };

/** HTML file content for server-side-only elements (`__elements.json`), where the key is the element's key */
export type ElementsFile = { elements: Record<string, string>; version?: string };

/** Response for server-rendered elements (`ELEMENT_PATH`), with HTML order matching the requested elements. Returns null on navigation redirect or `handle` error. */
export type ElementsResult = { html: string[] | null; version?: string };

/** Tag names, attributes, and properties of server-only elements */
export interface ServerElementParams {
  tag: string;
  attrs: Record<string, string>;
  props: Record<string, unknown>;
}

/**
 * The result of the form action; `S` indicates success, `F` indicates failure with `data`.
 * `status` is 200 on success, redirects to the target URL on redirect, and renders an error page on failure.
 */
export type ActionResult<S = unknown, F = unknown> =
  | { type: 'success'; status: 200; data: S }
  | { type: 'failure'; status: number; data: F }
  | { type: 'redirect'; location: string }
  | { type: 'error'; error: RouteError };
