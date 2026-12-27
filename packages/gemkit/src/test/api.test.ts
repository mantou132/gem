// Install the DOM shim before Gem initializes.
import '@mantou/gem-ssr';

import test from 'node:test';

import { history } from '@mantou/gem';

import { createApi, type EndpointMethods } from '../api';
import { CLIENT_HEADER, REDIRECT_HEADER } from '../constants';
import { type ActionFailure, fail, HttpError, RedirectError } from '../error';
import { actionStore, formActions } from '../navigation';
import type { Params } from '../page';
import { endpoint, type json } from '../request';
import type { Jsonify, MergeActions, Serializable, StandardSchemaV1 } from '../types';

test('createApi: builds paths from properties and arguments and dispatches HTTP methods', async ({ assert, mock }) => {
  const calls: [string, RequestInit][] = [];
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push([url, init]);
    if (url.startsWith('/api/locked')) return Response.json({ status: 403, message: 'Locked' }, { status: 403 });
    if (url === '/api/login') return new Response(null, { headers: { [REDIRECT_HEADER]: '/me' } });
    if (url === '/rss.xml') return new Response('<rss></rss>', { headers: { 'content-type': 'application/xml' } });
    return Response.json({ ok: true });
  });
  const apis = createApi();

  assert.deepEqual(await apis.api.likes('a b').POST({ count: 1 }), { ok: true });
  assert.deepEqual(calls.at(-1), [
    '/api/likes/a%20b',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', [CLIENT_HEADER]: '1' },
      body: '{"count":1}',
    },
  ]);
  await apis.api.likes.GET({ page: '2' });
  assert.deepEqual(calls.at(-1), ['/api/likes?page=2', { method: 'GET', headers: { [CLIENT_HEADER]: '1' } }]);
  // Fields with value `undefined` are not sent.
  await apis.api.likes.GET({ page: 2, tag: undefined });
  assert.equal(calls.at(-1)![0], '/api/likes?page=2');
  await apis.api.likes.GET({ tag: undefined });
  assert.equal(calls.at(-1)![0], '/api/likes');
  // Remaining parameters
  await apis.files('a', 'b/c').DELETE();
  assert.deepEqual(calls.at(-1), ['/files/a/b%2Fc', { method: 'DELETE', headers: { [CLIENT_HEADER]: '1' } }]);
  // Return raw response when not JSON
  assert.equal(await (await apis['rss.xml'].GET()).text(), '<rss></rss>');
  // Error
  await assert.rejects(apis.api.locked.POST(), (err) => err instanceof HttpError && err.status === 403);
  // On redirect, navigate on the client and reject with `RedirectError` after rendering. The `finally` block will execute.
  const pushed = mock.method(history, 'push', () => {});
  let settled = false;
  await assert.rejects(
    apis.api.login.POST({}).finally(() => (settled = true)),
    (err) => err instanceof RedirectError && err.location === '/me',
  );
  assert.equal(settled, true);
  assert.deepEqual(pushed.mock.calls[0].arguments[0], { path: '/me', query: '', hash: '' });
  // Not a thenable
  assert.equal(typeof (await apis.api), 'function');
});

test('formActions: infers action names and results from `actions` and returns spreadable form attributes', ({
  assert,
}) => {
  const actions = {
    login: async () => ({ errors: ['invalid'] }),
    logout: () => {},
  };
  const { login, logout } = formActions<typeof actions>();
  const props = login((result) => {
    const errors: string[] | undefined = result.type === 'success' ? result.data.errors : undefined;
    return errors;
  });
  assert.equal(props.method, 'post');
  assert.equal(props.action, '?/login');
  assert.equal(typeof props.onsubmit, 'function');
  assert.equal(logout().action, '?/logout');
  // @ts-expect-error Invalid action
  formActions<typeof actions>().register;
});

test('formActions: distinguishes success from `fail` and infers serialized `data`', () => {
  const actions = {
    sign: async (ok: boolean) => (ok ? { id: 1, at: new Date() } : fail(400, { error: 'required' as const })),
    reset: () => {},
  };
  const { sign, reset } = formActions<typeof actions>();
  sign((result) => {
    if (result.type === 'success') {
      const value: { id: number; at: string } = result.data;
      return value;
    }
    if (result.type === 'failure') {
      const value: { error: 'required' } = result.data;
      // @ts-expect-error Not the result of success
      result.data.id;
      return value;
    }
    const location: string = result.type === 'redirect' ? result.location : result.error.message;
    return location;
  });
  // When no return value is present, `data` is `undefined`.
  reset((result) => {
    const value: undefined = result.type === 'success' ? result.data : undefined;
    return value;
  });
  // No submission is `undefined`. Only successful and `fail` outcomes.
  void (() => {
    const result = sign.result;
    // @ts-expect-error Could be `undefined`
    result.type;
    // @ts-expect-error Redirects are excluded.
    if (result?.type === 'redirect') return;
  });
});

test('formActions: reads the matching action result from `actionStore`', ({ assert }) => {
  const { sign, other } = formActions<{ sign: () => ActionFailure<{ error: string }>; other: () => null }>();
  actionStore({ name: 'sign', result: { type: 'failure', status: 400, data: { error: 'required' } } });
  assert.deepEqual(sign.result, { type: 'failure', status: 400, data: { error: 'required' } });
  assert.equal(other.result, undefined);
  actionStore({ name: undefined, result: undefined });
  assert.equal(sign.result, undefined);
});

test('EndpointMethods: restricts `GET` and `DELETE` inputs to query parameters', () => {
  type Methods = EndpointMethods<{
    GET: (ctx: unknown, input: { page: number; tags: string[] }) => null;
    DELETE: (ctx: unknown, input?: { id: string; force?: boolean }) => null;
    POST: (ctx: unknown, input: { tags: string[] }) => null;
  }>;
  const call = <F extends (...args: any) => any>(_: F, ...args: Parameters<F>) => args;
  const methods = {} as Methods;
  // @ts-expect-error Arrays cannot be used as query parameters
  call(methods.GET, { page: 1, tags: ['a'] });
  call(methods.DELETE, { id: 'a', force: true });
  call(methods.DELETE);
  // The request body can be any JSON.
  call(methods.POST, { tags: ['a'] });
});

test('EndpointMethods: uses schema input types and falls back to output types for `unknown` fields', () => {
  // Only using types, and consistent with zod's `input` and `output`.
  const schema = <I, O>() => ({}) as StandardSchemaV1<I, O>;
  type Methods = EndpointMethods<{
    // `z.object({ count: z.number().default(1) }).default({ count: 1 })`
    POST: ReturnType<
      typeof endpoint<StandardSchemaV1<{ count?: number } | undefined, { count: number }>, Params, null>
    >;
    // `z.object({ page: z.coerce.number() })`
    GET: ReturnType<typeof endpoint<StandardSchemaV1<{ page: unknown }, { page: number }>, Params, null>>;
    // `z.object({ at: z.string().transform((s) => new Date(s)) })`
    PUT: ReturnType<typeof endpoint<StandardSchemaV1<{ at: string }, { at: Date }>, Params, null>>;
  }>;
  const call = <F extends (...args: any) => any>(_: F, ...args: Parameters<F>) => args;
  const methods = {} as Methods;
  // Can be omitted when a default value is provided.
  call(methods.POST);
  call(methods.POST, {});
  call(methods.POST, { count: 1 });
  // @ts-expect-error
  call(methods.POST, { count: '1' });
  // The input to the conversion is `unknown`, using output type
  call(methods.GET, { page: 2 });
  // @ts-expect-error
  call(methods.GET, { page: 'x' });
  // @ts-expect-error Must be passed
  call(methods.GET);
  // Type before `transform`
  call(methods.PUT, { at: '2026-01-01' });
  // @ts-expect-error
  call(methods.PUT, { at: new Date() });
  // The handler receives the output type
  endpoint(schema<{ count?: number } | undefined, { count: number }>(), (_, { count }) => count.toFixed());
});

test('EndpointMethods: infers serialized results and unwraps `json()` responses', async () => {
  type Methods = EndpointMethods<{
    GET: () => { at: Date; count: number };
    POST: () => Promise<ReturnType<typeof json<{ id: number }>>>;
    PUT: () => Response;
    DELETE: () => void;
    PATCH: (ctx: unknown, input: { ok: boolean }) => { ok: true } | ReturnType<typeof json<{ error: string }>>;
  }>;
  const methods = {} as Methods;
  const result = <F extends (...args: any) => Promise<any>>(_: F) => ({}) as Awaited<ReturnType<F>>;
  const get: { at: string; count: number } = result(methods.GET);
  // @ts-expect-error Convert `Date` to string
  const getBad: { at: Date } = result(methods.GET);
  const post: { id: number } = result(methods.POST);
  // @ts-expect-error Not the original `Response`
  const postBad: Response = result(methods.POST);
  const put: Response = result(methods.PUT);
  const del: null = result(methods.DELETE);
  const patch: { ok: true } | { error: string } = result(methods.PATCH);
  void [get, getBad, post, postBad, put, del, patch];
});

test('Jsonify: models the result of JSON serialization', () => {
  type Data = Jsonify<{
    date: Date;
    count: number;
    optional?: string;
    nested: { fn: () => void; list: (string | undefined)[]; at: Date[] };
    skipped: undefined;
  }>;
  const data: Data = { date: '', count: 1, nested: { list: ['a', null], at: [''] } };
  // @ts-expect-error Convert `Date` to string
  data.date = new Date();
  // @ts-expect-error Functions and fields with values of `undefined` are omitted.
  data.nested.fn;
  // @ts-expect-error
  data.skipped;
  const optional: string | undefined = data.optional;
  const any: Jsonify<any> = 1;
  void [optional, any];
});

test('MergeActions: lets inner actions override inherited actions by name', () => {
  type Root = { actions: { logout: () => 'root'; shared: () => 'root' } };
  type Blog = { actions: { shared: () => 'blog' } };
  type Page = { load: () => null };
  const { logout, shared } = formActions<MergeActions<[Root, Blog, Page]>>();
  logout((result) => {
    const value: 'root' | undefined = result.type === 'success' ? result.data : undefined;
    return value;
  });
  shared((result) => {
    // @ts-expect-error Overridden by the inner layer
    const value: 'root' | undefined = result.type === 'success' ? result.data : undefined;
    return value;
  });
  // @ts-expect-error Module without actions
  formActions<MergeActions<[Page]>>().logout;
});

test('Serializable: accepts JSON values and objects with `toJSON` and rejects unsupported types', () => {
  const ok: Serializable[] = [
    'str',
    1,
    true,
    null,
    undefined,
    new Date(),
    { a: 1, nested: [new Date(), { ok: true }] },
  ];
  // @ts-expect-error `bigint` is not serializable
  const big: Serializable = 1n;
  // @ts-expect-error Function is not serializable
  const fn: Serializable = () => {};
  // @ts-expect-error `symbol` is not serializable
  const sym: Serializable = Symbol('x');
  // @ts-expect-error `Map` is not serializable
  const map: Serializable = new Map([['a', 1]]);
  // @ts-expect-error `Set` is not serializable
  const set: Serializable = new Set([1, 2]);
  void [ok, big, fn, sym, map, set];
});
