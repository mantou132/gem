// For use with `@server()`/`@lazy()` compilation output. Imported at compile time from the module importing the decorator, no direct invocation required.
export { client, defineLazy, GemServerElement, lazy, server, stream } from '@mantou/gem-ssr/decorators';

export {
  type AgentTool,
  type AgentToolAnnotations,
  type AgentToolExecutionContext,
  type AgentToolOptions,
  agentTool,
} from './agent';
export { ActionFailure, type ErrorData, error, fail, HttpError, notFound, RedirectError, redirect } from './error';
export { formatTitle, type JsonLd, type Meta, type TitleOptions } from './head';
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
export { type SitemapEntry, sitemap } from './sitemap';
export { htmlTemplate } from './template';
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
