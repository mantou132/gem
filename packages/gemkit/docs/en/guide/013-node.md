# Node.js

Deploy the entire `dist` directory and the production dependencies. Run the start script from the project root.

```sh
npm start
```

`gemkit start` serves `dist/web` and renders other requests with `dist/server`. See [`gemkit start`](../reference/003-cli.md#gemkit-start) for the port, host and compression options.

Set `ORIGIN` when the app is behind a reverse proxy. It is used for `url` in `load`, `Secure` cookies and
the same-origin check. Without it, the origin comes from the `Host` header and the connection protocol,
which is HTTP behind a proxy that terminates TLS.

## Serving files

- **Static files**: hashed files in `dist/web/static` use `Cache-Control: public, max-age=31536000, immutable`.
  Other files, including prerendered pages and data files, use `no-cache` with an `ETag`, so a deploy takes
  effect immediately and unchanged files respond with 304. Range requests are supported, for example for
  video.
  The file list of `dist/web` is read at startup and requests don't touch the file system, so files added to
  `dist/web` at runtime are not served.
- **Compression**: the build compresses text files over 1 KB in `dist/web` to `.br` and `.gz`, which are served
  according to `Accept-Encoding`. Dynamically rendered responses are compressed on the fly without buffering
  streamed pages. A reverse proxy or CDN doesn't need to compress again. Compressing on the fly costs
  rendering CPU (about 10-20% lower throughput in tests), so behind a CDN or reverse proxy that compresses,
  turn it off with `gemkit start --no-compress`; files compressed at build time are still used. With a
  [deployment platform](./014-platforms.md) the platform compresses and no compressed files are written.
- **Shutdown**: on `SIGTERM` or `SIGINT` the server stops accepting connections and waits for in-flight requests
  and `waitUntil` background tasks, at most 30 seconds, then closes the remaining connections. The process
  exits once nothing else is pending, so close resources the app opened, such as database connections, in
  `process.on('SIGTERM')`.

The server process needs the dependencies of `@mantou/gemkit` and the app at runtime. In a container or a
managed Node host, install production dependencies and set the working directory to the project root
that contains `dist`.

## Custom server

`createApp` from `@mantou/gemkit/node` returns the app used by `gemkit start`, so you can use it in your own
server, for example to add WebSockets or an ISR store shared by several instances:

```ts
// server.ts
import { createServer } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { createApp } from '@mantou/gemkit/node';

const app = await createApp({ origin: process.env.ORIGIN, isrStore: createRedisStore() });
const server = createServer(getRequestListener(app.fetch));
server.on('upgrade', handleWebSocket);
server.listen(3000);

process.on('SIGTERM', () => server.close(() => app.drain()));
```

- `app.fetch(request)` is a standard fetch handler. Like `gemkit start`, it serves static files, renders pages
  and compresses responses. A Node.js `http` server needs `getRequestListener` from `@hono/node-server` to
  convert it, and so do frameworks like Express.
- `app.drain()` waits for `waitUntil` background tasks, such as ISR regeneration. Use it when closing the
  server.
- Options of `createApp`: `root` is the directory containing `dist`, the current directory by default;
  `origin` is the same as `ORIGIN`; `isrStore` is the ISR storage, files in `dist/cache` by default;
  `compress: false` turns off compressing dynamic responses.

`isrStore` implements `IsrStore`. Keys are paths of pages or data files, for example `/blog/index.html`:

```ts
interface IsrStore {
  /** Content and write time in milliseconds, `undefined` when missing */
  get(file: string): Promise<{ content: string; time: number } | undefined>;
  set(files: Map<string, string>): Promise<unknown>;
  delete(files: string[]): Promise<unknown>;
}
```
