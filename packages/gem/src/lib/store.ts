import { getRequestValue, isolate, isServer, ssrHooks } from './server';
import { addMicrotask, assignState, createUpdater, type Updater } from './utils';

export type Store<T = any> = Updater<T>;

/**@internal */
export const _StoreListenerMap = new WeakMap<Store<any>, Set<() => void>>();

const createListeners = () => new Set<() => void>();

/**
 * Create a store. The `key` is used to synchronize values from the server side in SSR, and the `swc-plugin-gem` `ssr` option will automatically add it to top-level stores of a module.
 */
export function createStore<T = any>(originStore: T, key?: string) {
  const listeners = createListeners();
  // Each request uses a unique value during SSR.
  const store = isolate(
    createUpdater(originStore, (value?: Partial<T>) => {
      assignState(store, value);
      listeners.forEach(addMicrotask);
      if (!isServer) return;
      // Listeners added to the request in SSR only apply to the current request and will not be triggered when other requests update the store.
      getRequestValue(listeners, createListeners).forEach(addMicrotask);
      if (key) ssrHooks.updateStore?.(key, store);
    }),
  );
  if (key) assignState(store, ssrHooks.createStore?.(key));
  _StoreListenerMap.set(store, listeners);
  return store;
}

export function connect(store: Store<any>, func: () => void) {
  const storeListeners = _StoreListenerMap.get(store);
  const listeners = storeListeners && getRequestValue(storeListeners, createListeners);
  listeners?.add(func);
  return () => listeners?.delete(func);
}
