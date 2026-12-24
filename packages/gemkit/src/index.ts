// 供 `@server()`/`@lazy()` 的编译产物使用，编译时从导入装饰器的模块中导入，不需要直接调用
export { client, defineLazy, GemServerElement, lazy, server } from '@mantou/gem-ssr/decorators';

export { type AgentTool, type AgentToolOptions, agentTool } from './agent';
export { ActionFailure, type ErrorData, error, fail, HttpError, notFound, RedirectError, redirect } from './error';
export type { Meta } from './meta';
export {
  type ActionResultOf,
  actionStore,
  type FormAction,
  type FormActions,
  formActions,
  invalidate,
  navigationStore,
  routeStore,
  submitAction,
} from './navigation';
export {
  type LayoutOptions,
  layout,
  type PageOptions,
  type Params,
  page,
  type RouteContext,
} from './page';
export {
  action,
  type EndpointInput,
  endpoint,
  formDataToObject,
  getRequestEvent,
  json,
  revalidatePath,
} from './request';
export {
  formatSitemap,
  formatSitemapIndex,
  type SitemapEntry,
  type SitemapIndexEntry,
  sitemap,
  sitemapIndex,
} from './sitemap';
export { htmlTemplate } from './template';
export { formatTitle, type TitleOptions } from './title';
export type {
  ActionResult,
  AppClientModule,
  AppServerModule,
  CookieOptions,
  Cookies,
  EndpointModule,
  Handle,
  JSONResponse,
  Jsonify,
  Locals,
  Platform,
  PlatformContext,
  PlatformEnv,
  RequestEvent,
  RequestHandler,
  RequestMethod,
  SchemaIssue,
  Serializable,
  ServerContext,
  ServerModule,
  StandardSchemaV1,
} from './types';
