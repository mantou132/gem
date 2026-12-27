import { createStore } from '@mantou/gem/lib/store';

import type { UseCacheStoreOptions } from '../lib/utils';
import { createCacheStore } from '../lib/utils';

export type PaginationReq = {
  page: number;
  size: number;
};

export type PaginationRes<T> =
  | {
      list: T[];
      // Total number of items across all pages
      count: number;
    }
  | {
      list: T[];
      // Total number of pages
      total: number;
    };

export type PageInit = { ids?: string[]; loading?: boolean };

export type PaginationStore<T> = {
  // Total number of pages
  total: number;
  // Only store ID per page of data
  pagination: Partial<{ [page: number]: PageInit }>;
  // Each data item
  items: Partial<{ [id: string]: T }>;
  // Loading... Preventing duplicate requests
  loader: Partial<Record<string, Promise<T>>>;
  // Used to trigger the fetch event of `<dy-pro-table>`
  updatedItem?: T;
  // A convenient method that is not cached
  getData: (page?: number) => (T | undefined)[] | undefined;
  isLoading: (page?: number) => boolean;
};

export type PaginationStoreOptions<T> = {
  // Persist cache key. Do not persist if not provided.
  storageKey?: string;
  // Specify the unique key of item
  idKey?: keyof T;
  // Does the page data contain an item? If yes, no additional updateItem call is needed.
  pageContainItem?: boolean;
  // Whether to cache the Item. If not cached, the content in store.items might be empty.
  cacheItems?: boolean;
} & UseCacheStoreOptions<T>;

export function createPaginationStore<T extends Record<string, any>>(options: PaginationStoreOptions<T>) {
  const { idKey = 'id', storageKey, cacheItems, pageContainItem, ...rest } = options;

  const cacheExcludeKeys: (keyof PaginationStore<T>)[] = ['loader', 'updatedItem'];
  if (!cacheItems) cacheExcludeKeys.push('items');

  const initStore: PaginationStore<T> = {
    total: 0,
    pagination: {},
    items: {},
    loader: {},
    getData(page = 1) {
      return store.pagination[page]?.ids?.map((id) => store.items[id]);
    },
    isLoading(page = 1) {
      return !!store.pagination[page]?.loading;
    },
  };
  const { store, saveStore } = storageKey
    ? createCacheStore<PaginationStore<T>>(storageKey, initStore, {
        ...rest,
        cacheExcludeKeys,
      })
    : { store: createStore(initStore), saveStore: () => {} };

  const changePage = (page: number, content: Partial<PageInit>) => {
    store.pagination[page] = { ...store.pagination[page], ...content };
    store();
  };

  // Specify API function and parameters to update Store
  const updatePage = async <Req extends PaginationReq>(request: (q: Req) => Promise<PaginationRes<any>>, q?: Req) => {
    const req = q || ({ page: 1, size: 10_000 } as Req);
    changePage(req.page, { loading: true });
    try {
      const result = await request(req);
      changePage(req.page, { ids: result.list.map((e) => e[idKey]) });

      if (pageContainItem) {
        result.list.forEach((e) => (store.items[e[idKey]] = e));
      }

      store({ total: 'total' in result ? result.total : Math.ceil(result.count / req.size) });
    } finally {
      changePage(req.page, { loading: false });
    }
  };

  const updateItem = async (request: ((id: string) => Promise<T>) | T, id?: string) => {
    if (typeof request !== 'function') {
      const item = request;
      store.items[item[idKey]] = item;
      store.updatedItem = item;
      store();
      return;
    }
    if (id === undefined) {
      return;
    }
    if (store.loader[id]) return;
    const loader = request(id);
    store.loader[id] = loader;
    store();
    try {
      const item = await loader;
      store.items[item[idKey]] = item;
      store();
    } finally {
      delete store.loader[id];
      store();
    }
  };

  return {
    store,
    saveStore,
    updateItem,
    updatePage,
  };
}
