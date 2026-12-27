import path from 'node:path';
import { after } from 'node:test';
import { Worker } from 'node:worker_threads';

// Server-side rendering executes in a worker and is isolated from the client's DOM environment.
const worker = new Worker(`require('tsx/cjs');require(${JSON.stringify(path.join(__dirname, 'ssr-worker.ts'))})`, {
  eval: true,
});
after(() => worker.terminate());

let id = 0;
const pending = new Map<number, { resolve: (html: string) => void; reject: (err: unknown) => void }>();
worker.on('error', (error) => {
  pending.forEach(({ reject }) => reject(error));
  pending.clear();
});
worker.on('message', ({ id, html, error }) => {
  const { resolve, reject } = pending.get(id)!;
  pending.delete(id);
  error ? reject(error) : resolve(html);
});

/** In server-side rendering, the fixture module-exported function's return value can be `[result, options]`. */
export function ssr(fixture: string, name: string, ...args: unknown[]) {
  return new Promise<string>((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    worker.postMessage({ id, file: path.join(__dirname, 'fixtures', fixture), name, args });
  });
}
