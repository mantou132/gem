import { devtools } from 'webextension-polyfill';

import { preload } from './scripts/preload';
import { configureStore } from './store';

const preloadSource = preload.toString();

/**
 * execution script in page
 * @param func A function that can be converted into a string and does not rely on external variables
 * @param args Array serializable using JSON
 */
export async function execution<Func extends (...rest: any) => any>(
  func: Func,
  args: Parameters<Func>,
  options: Parameters<typeof devtools.inspectedWindow.eval>[1] = {},
): Promise<ReturnType<Func>> {
  const source = func.toString();
  const evalResult = await devtools.inspectedWindow.eval(
    `(${preloadSource})();(${source}).apply(null, ${JSON.stringify(args)})`,
    // Firefox not support frameURL: undefined
    JSON.parse(
      JSON.stringify({
        frameURL: configureStore.currentFrameURL || undefined,
        ...options,
      }),
    ),
  );
  // func Do not return an array. Otherwise, it's hard to distinguish the format.
  const [data, errorInfo] = Array.isArray(evalResult) ? evalResult : [evalResult, undefined];
  if (errorInfo) {
    throw {
      source,
      ...errorInfo,
    };
  }
  return data;
}
