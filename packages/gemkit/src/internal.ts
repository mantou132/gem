// 供 `.gemkit` 中生成的代码使用，不属于公开 API

export { createApi, type EndpointMethods } from './api';
export { getPreferredLanguage, localizePath, saveLanguage, splitLanguage } from './i18n';
export { RouteI18n, setI18n } from './navigation';
export { setOutlets } from './outlet';
export { errorRoute, layoutRoute, pageRoute, type RouteInfo } from './route';
export type { MergeActions } from './types';
