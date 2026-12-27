import { parentPort } from 'node:worker_threads';

import { renderToString, runInRequest } from '../index';

parentPort!.on('message', async ({ id, file, name, args }) => {
  try {
    // Executed in the request, the fixture can set the request state.
    const html = await runInRequest(async () => {
      // Can be an async function, for example, switching the language before rendering.
      const value = await require(file)[name](...args);
      const [result, options] = Array.isArray(value) ? value : [value];
      return renderToString(result, options);
    });
    parentPort!.postMessage({ id, html });
  } catch (error) {
    parentPort!.postMessage({ id, error });
  }
});
