import type { API } from 'typescript/async';
import type { Disposable, ExtensionAPI, LspMiddlewareMethod, LspMiddlewareTransformer } from 'typescript/vscode';

import type { GemConfiguration } from './configuration';
import { defaultConfiguration } from './configuration';
import type { GemService } from './middleware';
import { createGemMiddleware } from './middleware';
import { loadTsModules } from './ts';

export const TS7_EXTENSION_ID = 'TypeScriptTeam.native-preview';

// Register middleware on the VS Code TypeScript 7 extension and share the same transformation with the LSP proxy.
export function registerGemMiddleware(
  ts7: ExtensionAPI,
  getConfig: () => Partial<GemConfiguration>,
  /** File modification event with file URI parameter. Middleware does not receive document sync notifications */
  onDidChangeFiles: (listener: (uri: string) => void) => Disposable,
  /** Called during the initial startup of the language server, beyond the functionality registered by the host middleware. */
  onDidActivate: (service: GemService) => void,
): Disposable[] {
  let api: Promise<API<true>> | undefined;
  const getApi = () => api ?? Promise.reject(new Error('TypeScript 7 language server is not initialized'));
  const service = createGemMiddleware(getApi, () => ({ ...defaultConfiguration, ...getConfig() }));
  const { middleware, invalidate } = service;

  // After each language server initialization, load a version-matched API client from the TypeScript it uses. Previous connections become invalid.
  // If already initialized, newly registered listeners are invoked immediately.
  const onInitialized = ts7.onLanguageServerInitialized((sdk) => {
    const oldApi = api;
    api = loadTsModules(sdk).then(async (modules) => {
      const pipe = await sdk.initializeAPIConnection();
      return modules.api.API.fromLSPConnection({ pipe });
    });
    oldApi?.then((old) => old.close()).catch(() => {});
    invalidate();
    if (!oldApi) onDidActivate(service);
  });

  const registrations = Object.entries(middleware).map(([method, transformer]) =>
    ts7.registerLspMiddleware(
      method as LspMiddlewareMethod,
      transformer as LspMiddlewareTransformer<LspMiddlewareMethod>,
    ),
  );
  return [onInitialized, onDidChangeFiles((uri) => invalidate(uri)), ...registrations];
}
