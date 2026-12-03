// https://github.com/WICG/navigation-api#stakeholder-feedback

import { getRequestValue } from './server';
import { connect, createStore } from './store';
import { absoluteLocation, cleanObject, GemError, QueryString } from './utils';

const nativeHistory = globalThis.history;
const nativePushState: typeof nativeHistory.pushState = nativeHistory.pushState.bind(nativeHistory);
const nativeReplaceState: typeof nativeHistory.replaceState = nativeHistory.replaceState.bind(nativeHistory);

let key = 0;
const getKey = () => `${performance.now()}-${++key}`;

export interface HistoryState {
  $hasCloseHandle: boolean;
  $hasOpenHandle: boolean;
  $hasShouldCloseHandle: boolean;
  $key: string;
  [index: string]: any;
}

const store = createStore<HistoryState>({
  $hasCloseHandle: false,
  $hasOpenHandle: false,
  $hasShouldCloseHandle: false,
  $key: '',
});

export interface UpdateHistoryParams {
  title?: string;
  path?: string; // 不包括 basePath，只有根目录储存末尾斜杠
  query?: string | QueryString; // 包含 `?`
  hash?: string; // 包含 `#`，不进行编码，方便比较
  // 以下为看不见的状态
  open?: () => void; // 按下前进键时执行
  close?: () => void; // 按下返回键时执行
  shouldClose?: () => boolean; // 按下返回键时判断是否执行 close 函数，返回为 false 时不执行，并恢复 history
  data?: any; // 同 history.state
}

// 实际应用值
type HistoryParams = Omit<UpdateHistoryParams, 'query'> & {
  title: string;
  path: string;
  query: QueryString;
  hash: string;
};

const globalParamsMap = new Map<string, HistoryParams>();
// SSR 时每个请求使用独立的记录，请求结束后释放
// 从全局复制初始记录（设置 basePath 等操作需要它），记录会被原地修改，所以也要复制
const copyParamsMap = () => new Map([...globalParamsMap].map(([k, v]) => [k, { ...v }]));
const getParamsMap = () => getRequestValue(globalParamsMap, copyParamsMap);

// 内部状态字段，不能由外部设置
const internalStateKeys = ['$key', '$hasCloseHandle', '$hasOpenHandle', '$hasShouldCloseHandle'] as const;

function validData(data: any) {
  if (store.$key === data?.$key) return;
  for (const key of internalStateKeys) {
    if (data?.[key]) throw new GemError(`\`${key}\` is not allowed`);
  }
}

function getUrlBarPath(internalPath: string) {
  return gemHistory.basePath ? gemHistory.basePath + internalPath : internalPath;
}

function getInternalPath(urlBarPath: string) {
  if (urlBarPath === gemHistory.basePath) return '/';
  return urlBarPath.replace(new RegExp(`^${gemHistory.basePath}/`), '/');
}

// 切换到新的历史记录状态
function changeState(state: HistoryState) {
  gemHistory.dispatchEvent(new CustomEvent('beforechange'));
  cleanObject(store);
  store(state);
}

function normalizeParams(params: UpdateHistoryParams): HistoryParams {
  const current =
    gemHistory.getParams() ||
    ({ path: getInternalPath(location.pathname), query: new QueryString(), title: document.title } as HistoryParams);
  // 没提供 path 使用当前 path
  const path = params.path ? absoluteLocation(current.path, params.path) : getInternalPath(location.pathname);
  // 没提供 query 又没有提供 path 时使用当前 search
  const newQueryObject = new QueryString(params.query ?? (params.path ? '' : location.search));
  const queryChanged = String(newQueryObject) !== String(current.query);
  const query = queryChanged ? newQueryObject : current.query;
  const urlChanged = path !== current.path || queryChanged;
  // 没提供 title 又没有改变 URL 时使用当前 title
  // 不使用 document.title，它可能已被格式化（例如添加了网站名后缀）
  const title = params.title || (urlChanged ? '' : current.title);
  const statusChanged = params.close || params.data || params.open || params.shouldClose;
  // 没提供 hash 又没有改变 URL 仅仅是状态更新时使用当前 hash
  const hash = decodeURIComponent(params.hash ?? (!urlChanged && statusChanged ? location.hash : ''));
  return { ...params, title, path, query, hash };
}

function updateHistory(p: UpdateHistoryParams, native: typeof nativeHistory.pushState) {
  validData(p.data);
  const params = normalizeParams(p);
  const { title, path, query, hash, close, open, shouldClose, data } = params;
  const state: HistoryState = {
    $hasCloseHandle: !!close,
    $hasOpenHandle: !!open,
    $hasShouldCloseHandle: !!shouldClose,
    $key: getKey(),
    $title: title,
    ...data,
  };
  getParamsMap().set(state.$key, params);
  changeState(state);
  const url = getUrlBarPath(path) + new QueryString(query) + hash;
  const prevHash = decodeURIComponent(location.hash);
  native(state, title, url);
  if (prevHash !== hash) dispatchEvent(new CustomEvent('hashchange'));
}

// 跨框架时，调用者对 basePath 无感知
function updateHistoryByNative(
  data: any,
  title: string,
  originUrl: string | URL | null | undefined,
  native: typeof nativeHistory.pushState,
) {
  const { pathname, search, hash } =
    originUrl == null || originUrl === '' ? location : new URL(originUrl, location.href);
  updateHistory({ path: pathname, query: search, hash, title, data }, native);
}

const gemBasePathStore = createStore({
  basePath: '',
});

class GemHistory extends EventTarget {
  get store() {
    return store;
  }
  get currentKey() {
    return store.$key;
  }
  get basePath() {
    return gemBasePathStore.basePath;
  }
  set basePath(basePath: string) {
    // 应用初始化的时候设置
    gemBasePathStore({ basePath });
    // paramsMap 更新后 ui 才会更新
    Object.assign(this.getParams(), { path: getInternalPath(location.pathname) });
  }
  getParams() {
    return getParamsMap().get(store.$key)!;
  }
  updateParams(params: UpdateHistoryParams) {
    Object.assign(this.getParams(), params);
    store();
  }
  push(params: UpdateHistoryParams) {
    updateHistory(params, nativePushState);
  }
  replace(params: UpdateHistoryParams) {
    updateHistory(params, nativeReplaceState);
  }
  pushIgnoreCloseHandle(params: UpdateHistoryParams) {
    if (store.$hasCloseHandle) {
      this.getParams()?.close?.();
      this.replace(params);
    } else {
      this.push(params);
    }
  }
  forward() {
    nativeHistory.forward();
  }
  back() {
    nativeHistory.back();
  }
}

// `<gem-**>` 只读写父应用 `basePath`
const gemHistory = new GemHistory();

const gemTitleStore = createStore({ defaultTitle: document.title, url: '', title: '' });

const HISTORY = { history: gemHistory, titleStore: gemTitleStore, basePathStore: gemBasePathStore };

declare global {
  var _GEMHISTORY: typeof HISTORY | undefined;
}

if (!globalThis._GEMHISTORY) {
  globalThis._GEMHISTORY = HISTORY;

  nativeHistory.pushState = (state: any, title: string, path?: string | URL | null) => {
    updateHistoryByNative(state, title, path, nativePushState);
  };

  nativeHistory.replaceState = (state: any, title: string, path?: string | URL | null) => {
    updateHistoryByNative(state, title, path, nativeReplaceState);
  };

  // 点击 `<a>`
  addEventListener('hashchange', ({ isTrusted }) => {
    if (isTrusted) {
      gemHistory.replace({ hash: location.hash });
    }
  });

  if (!nativeHistory.state) {
    // 初始化 historyState
    const { protocol, pathname, search, hash } = location;
    // 支持在 `data:` `blob:` 中 `import`
    if (protocol.startsWith('http') || protocol.startsWith('tauri'))
      gemHistory.replace({ path: pathname, query: search, hash });
  } else if (nativeHistory.state.$hasCloseHandle) {
    store(nativeHistory.state);
    const params = normalizeParams({ title: document.title });
    getParamsMap().set(store.$key, params);
    // 有 handle 返回键的页面刷新需要清除返回 handler
    gemHistory.back();
  } else {
    // 有 gem 历史的正常普通刷新, 储存 params
    const params = normalizeParams({ title: document.title, hash: location.hash });
    store({
      $key: getKey(),
      ...(nativeHistory.state || {}),
    });
    getParamsMap().set(store.$key, params);
  }

  connect(gemTitleStore, () => {
    const params = gemHistory.getParams();
    if (params) {
      params.title = gemTitleStore.title;
    }
  });

  connect(store, () => {
    const { title } = gemHistory.getParams();
    if (title !== gemTitleStore.title) {
      gemTitleStore({ title });
    }
  });

  /**
   * 表示 popstate handler 中正在进行导航
   */
  let navigating = false;
  addEventListener('popstate', (event) => {
    const newState = event.state as HistoryState | null;
    if (!newState?.$key) {
      // 比如作为其他框架 app 的宿主 app
      return;
    }
    if (navigating) {
      navigating = false;
      return;
    }

    // 处理 forward or back
    // replace 不会触发

    // 刷新后再导航需要从当前 state 中构建 params
    // 理论上该条历史记录中不会出现事件处理器
    // 子 app 导航也需要从 state 中构建 params
    if (!getParamsMap().has(newState.$key)) {
      const { pathname, search, hash } = location;
      getParamsMap().set(newState.$key, {
        path: getInternalPath(pathname),
        query: new QueryString(search),
        hash: decodeURIComponent(hash),
        title: gemTitleStore.title || newState.$title, // document.title 是导航前的
        data: newState,
      });
    }

    // url 变化前 historyItem
    const prevState = store;
    const isForward = parseFloat(newState.$key) > parseFloat(prevState.$key);
    if (isForward && newState.$hasOpenHandle) {
      // 返回键关闭的 modal 能前进键重新打开
      // 刷新后不能工作：刷新后 historyItem 中只有 url
      // 能在子 app 中工作
      getParamsMap().get(newState.$key)?.open?.();
    } else if (prevState.$hasCloseHandle) {
      const prevParams = getParamsMap().get(prevState.$key);
      const closeHandle = prevParams?.close;
      const shouldCloseHandle = prevParams?.shouldClose;
      const notAllowClose = shouldCloseHandle && !shouldCloseHandle();
      if (notAllowClose) {
        navigating = true;
        gemHistory.forward(); // 将重新触发 popstate
        return; // 历史记录栈位置没有变化，不需要后面的 updateStore
      } else {
        // handle 返回键
        if (closeHandle) {
          closeHandle();
        } else if (newState.$hasCloseHandle) {
          // 有 modal 的页面刷新会执行 back 触发 popstate
          // 如果是二级 modal 页面刷新
          // 则还需要进行一次 back
          // !!! 不完美：三级 modal 页面刷新不支持返回到初始页面
          navigating = true;
          gemHistory.back();
        }
      }
    }

    changeState(newState);
  });
}

const { history, titleStore, basePathStore } = globalThis._GEMHISTORY;

export { basePathStore, history, titleStore };

type Params = Record<string, string>;
type Matcher = (path: string) => Params | null | undefined;

const UNNAMED_PARAM_PREFIX = '_';

// 不支持 `URLPattern` 时转换成正则
// '/test/:a' /^\/test\/(?<a>[^/]+)$/
// '/test/:a/b' /^\/test\/(?<a>[^/]+)\/b$/
// '/test/*' /^\/test\/(?<_0>.*)$/
// '/test/:a/*' /^\/test\/(?<a>[^/]+)\/(?<_0>.*)$/
// '/test/*/:b' /^\/test\/(?<_0>.*)\/(?<b>[^/]+)$/
function createRegExpMatcher(pattern: string): Matcher {
  let i = 0;
  const source = pattern.replace(/:[^/$]+|\*/g, (name) =>
    name === '*' ? `(?<${UNNAMED_PARAM_PREFIX}${i++}>.*)` : `(?<${name.slice(1)}>[^/]+)`,
  );
  const reg = new RegExp(`^${source}$`);
  return (path) => {
    const result = path.match(reg);
    if (!result) return null;
    const params: Params = {};
    for (const key in result.groups) {
      params[key.startsWith(UNNAMED_PARAM_PREFIX) ? key.slice(1) : key] = result.groups[key];
    }
    return params;
  };
}

// pattern 开头不含参数和特殊字符的部分
const LITERAL_PREFIX = /^[\w\-./~]*/;

// `URLPattern` 的创建和 `exec` 都比较慢，不含参数时直接比较，否则先检查固定的开头
function createMatcher(pattern: string): Matcher {
  const literal = LITERAL_PREFIX.exec(pattern)![0];
  if (literal === pattern) return (path) => (path === pattern ? {} : null);
  // 根 layout 的 pattern
  if (pattern === '*') return (path) => ({ 0: path });
  if (!globalThis.URLPattern) return createRegExpMatcher(pattern);
  const urlPattern = new URLPattern({ pathname: pattern });
  // 参数前的 `/` 可能是可选的，例如 `/a/:b?` 匹配 `/a`
  const prefix = literal.replace(/\/$/, '');
  return (path) =>
    path.startsWith(prefix) ? (urlPattern.exec({ pathname: path })?.pathname.groups as Params | undefined) : null;
}

// pattern 来自路由定义，数量有限
const matchers = new Map<string, Matcher>();

/**
 * - 大小写敏感
 * - 匹配成功时返回 params
 * - 以 `/` 结尾时能不带 `/` 结尾的路径
 * - `*` 匹配到的 params 名称为数字
 *
 * @example
 * ```js
 * matchPath(`/a/b/:c/:d`,`/a/b/1/2`);
 * matchPath(`/a/b/:c/:d`,`/a/b/1/2/`);
 * matchPath(`/a/b/*`,`/a/b/1/2/`);
 * ```
 */
export function matchPath(pattern: string, path: string) {
  let match = matchers.get(pattern);
  if (!match) matchers.set(pattern, (match = createMatcher(pattern)));
  return match(path) || match(`${path}/`) || null;
}

// params 中的成员不会验证
export interface RouteOptions extends Omit<UpdateHistoryParams, 'path'> {
  params?: Record<string, string>;
}

// 从路由创建路径
// 不包含 basePath
export function createPath(route: { pattern: string }, options?: RouteOptions) {
  // /a/* /a/:0
  // /a/*/:b/* /a/:0/:b/:1
  let i = 0;
  let path = route.pattern.replaceAll('*', () => `:${i++}`);
  const params = options?.params;
  if (params) {
    Object.keys(params).forEach((key) => {
      path = path.replace(new RegExp(`:${key}`, 'g'), params[key]);
    });
  }
  return path;
}

export function createHistoryParams(route: { pattern: string }, options?: RouteOptions): UpdateHistoryParams {
  const path = createPath(route, options);
  return {
    path,
    ...options,
  };
}
