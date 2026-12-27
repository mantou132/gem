#!/usr/bin/env node

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import module, { createRequire } from 'node:module';
import path from 'node:path';
import url, { pathToFileURL } from 'node:url';

import type { Color } from '@mantou/vscode-css-languageservice';
import type { API } from 'typescript/async';
import type { Range } from 'typescript/vscode';
import { createTypeScriptModuleLoader } from 'typescript/vscode';
import type {
  MessageReader,
  MessageWriter,
  NotificationMessage,
  RequestMessage,
  ResponseMessage,
} from 'vscode-jsonrpc/node.js';
import { Message, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node.js';

import type { GemConfiguration } from './configuration';
import { defaultConfiguration } from './configuration';
import type { Transformer } from './middleware';
import { createGemMiddleware } from './middleware';
import { loadTsModules } from './ts';

// The editor starts the language server with the project root directory as the working directory.
// TypeScript 7.0's API is available under `typescript/unstable/*`, while from 7.1, it's available in stable paths like `typescript/async`.
function resolveProjectTypeScript7() {
  try {
    const require = createRequire(path.join(process.cwd(), 'package.json'));
    require.resolve('typescript/async');
    return path.dirname(require.resolve('typescript/package.json'));
  } catch {}
}

// Project support is provided by vtsls + ts-gem-plugin when it is not TypeScript 7.
// The editor cannot skip the language server registered by extensions, so launching a server with no capabilities is initiated.
function startNoopServer(clientReader: MessageReader, clientWriter: MessageWriter) {
  clientReader.listen((msg) => {
    if (Message.isRequest(msg)) {
      const result = msg.method === 'initialize' ? { capabilities: {} } : null;
      clientWriter.write({ jsonrpc: '2.0', id: msg.id, result } as ResponseMessage);
    } else if (Message.isNotification(msg) && msg.method === 'exit') {
      process.exit(0);
    }
  });
}

type FileChangeParams = { textDocument?: { uri: string }; changes?: { uri: string }[] };

type ColorParams = { textDocument: { uri: string }; color: Color; range: Range };

// Edits in the editor, as well as modifications on disk (e.g. `git checkout`)
function getChangedFiles({ method, params }: NotificationMessage) {
  switch (method) {
    case 'textDocument/didChange':
    case 'textDocument/didClose':
      return [(params as FileChangeParams).textDocument!.uri];
    case 'workspace/didChangeWatchedFiles':
      return (params as FileChangeParams).changes!.map(({ uri }) => uri);
    default:
      return [];
  }
}

async function startProxy(tsDir: string, clientReader: MessageReader, clientWriter: MessageWriter) {
  // API client and launched tsc come from the same TypeScript
  const modules = await loadTsModules(createTypeScriptModuleLoader(path.join(tsDir, 'package.json')));
  const { default: getExePath } = await import(pathToFileURL(path.join(tsDir, 'lib/getExePath.js')).href);
  // TypeScript 7.1 requires a Node module to be provided. Previous versions ignored the parameter.
  const server = spawn(getExePath({ fs, module, path, url }), ['--lsp', '--stdio'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  server.on('exit', (code) => process.exit(code ?? 0));
  process.stdin.on('end', () => server.kill());
  const serverReader = new StreamMessageReader(server.stdout);
  const serverWriter = new StreamMessageWriter(server.stdin);

  // Proxy requests sent to tsc. Do not forward responses to the editor
  const ownRequests = new Map<string, (msg: ResponseMessage) => void>();
  let ownId = 0;
  const request = <R>(method: string, params: unknown) =>
    new Promise<R>((resolve, reject) => {
      const id = `gem:${ownId++}`;
      ownRequests.set(id, (msg) => (msg.error ? reject(msg.error) : resolve(msg.result as R)));
      serverWriter.write({ jsonrpc: '2.0', id, method, params } as RequestMessage);
    });

  const { promise: api, resolve: resolveApi } = Promise.withResolvers<API<true>>();
  // The editor provides configuration via `initializationOptions.gem` or `settings.gem`.
  let config = defaultConfiguration;
  const updateConfig = (gem?: Partial<GemConfiguration>) => {
    if (gem) config = { ...defaultConfiguration, ...gem };
  };
  const { middleware, invalidate, documentColors, colorPresentations } = createGemMiddleware(
    () => api,
    () => config,
    (params) => request('textDocument/rename', params),
  );
  type Method = keyof typeof middleware;
  const pendingRequests = new Map<RequestMessage['id'], RequestMessage>();
  let initializeId: RequestMessage['id'] | undefined;

  // TypeScript does not provide colors. The proxy responds directly.
  const colorRequests = {
    'textDocument/documentColor': ({ textDocument }: ColorParams) => documentColors(textDocument.uri),
    'textDocument/colorPresentation': ({ color, range }: ColorParams) => colorPresentations(color, range),
  };

  clientReader.listen(async (msg) => {
    if (Message.isRequest(msg) && msg.method in colorRequests) {
      const handler = colorRequests[msg.method as keyof typeof colorRequests];
      const result = await Promise.resolve(handler(msg.params as ColorParams)).catch(() => null);
      clientWriter.write({ jsonrpc: '2.0', id: msg.id, result } as ResponseMessage);
      return;
    }
    if (Message.isRequest(msg) && msg.method === 'initialize') {
      initializeId = msg.id;
      updateConfig((msg.params as { initializationOptions?: { gem?: GemConfiguration } }).initializationOptions?.gem);
    }
    if (Message.isNotification(msg) && msg.method === 'workspace/didChangeConfiguration') {
      updateConfig((msg.params as { settings?: { gem?: GemConfiguration } }).settings?.gem);
    }
    if (Message.isNotification(msg)) for (const uri of getChangedFiles(msg)) invalidate(uri);
    if (Message.isRequest(msg) && msg.method in middleware) pendingRequests.set(msg.id, msg);
    serverWriter.write(msg);
    if (Message.isNotification(msg) && msg.method === 'initialized') {
      const { pipe } = await request<{ pipe: string }>('custom/initializeAPISession', {});
      resolveApi(await modules.api.API.fromLSPConnection({ pipe }));
    }
  });

  serverReader.listen(async (msg) => {
    if (Message.isResponse(msg) && ownRequests.has(msg.id as string)) {
      ownRequests.get(msg.id as string)!(msg);
      ownRequests.delete(msg.id as string);
      return;
    }
    if (Message.isResponse(msg) && msg.id === initializeId) {
      (msg.result as { capabilities: Record<string, unknown> }).capabilities.colorProvider = true;
    }
    const req = Message.isResponse(msg) && pendingRequests.get(msg.id!);
    if (req) {
      pendingRequests.delete(req.id);
      const response = msg as ResponseMessage;
      const transform = middleware[req.method as Method] as Transformer<unknown, ResponseMessage['result']>;
      if (response.error) {
        // TypeScript may return an error for positions in templates (e.g. `prepareRename`); replace the error when Gem can handle it.
        // The VS Code middleware does not handle error responses.
        const result = await transform(null, { params: req.params }).catch(() => null);
        clientWriter.write(result === null ? response : { jsonrpc: response.jsonrpc, id: response.id, result });
      } else {
        // Consistent with VS Code middleware: use original response on transformation failure
        try {
          response.result = await transform(response.result, { params: req.params });
        } catch (err) {
          process.stderr.write(`[ts-gem-lsp] ${req.method}: ${err}\n`);
        }
        clientWriter.write(response);
      }
      return;
    }
    clientWriter.write(msg);
  });
}

const clientReader = new StreamMessageReader(process.stdin);
const clientWriter = new StreamMessageWriter(process.stdout);
const tsDir = resolveProjectTypeScript7();
if (tsDir) {
  await startProxy(tsDir, clientReader, clientWriter);
} else {
  startNoopServer(clientReader, clientWriter);
}
