import type * as AstModule from 'typescript/ast';
import type * as ApiModule from 'typescript/async';

export interface TsModules {
  ast: typeof AstModule;
  api: typeof ApiModule;
}

export interface TsModuleLoader {
  importModule(exportPath: string): Promise<unknown>;
}

/**
 * The API client must match the TypeScript version of the language server, so runtime modules (including enums) are injected after loading by the host.
 * Do not directly import TypeScript from dependencies
 */
export let ts: TsModules;

export async function loadTsModules(loader: TsModuleLoader) {
  const [ast, api] = await Promise.all([
    loader.importModule('typescript/ast'),
    loader.importModule('typescript/async'),
  ]);
  ts = { ast, api } as TsModules;
  return ts;
}
