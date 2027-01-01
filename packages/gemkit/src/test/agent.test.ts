// Install the DOM shim before Gem initializes.
import '@mantou/gem-ssr';

import test from 'node:test';

import { agentTool as gemAgentTool, registerAgentTool as gemRegisterAgentTool } from '@mantou/gem/lib/webmcp';

import { type AgentTool, agentTool, registerAgentTool } from '../agent';

test('agentTool: GemKit retains the same WebMCP exports from Gem', ({ assert }) => {
  assert.equal(agentTool, gemAgentTool);
  assert.equal(registerAgentTool, gemRegisterAgentTool);
});

function createTool(name: string, description = name): AgentTool {
  return {
    name,
    description,
    inputSchema: { type: 'object', properties: {} },
    execute: () => undefined,
  };
}

test('agentTool: registers with WebMCP and unregisters on abort', ({ assert }) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const events: string[] = [];
  const context = {
    registerTool(tool: AgentTool, options?: { signal?: AbortSignal }) {
      events.push(`register:${tool.name}`);
      assert.equal(options?.signal instanceof AbortSignal, true);
      options?.signal?.addEventListener('abort', () => events.push('abort'));
    },
  };
  Object.defineProperty(globalThis, 'document', {
    value: { modelContext: context },
    configurable: true,
    writable: true,
  });

  try {
    const dispose = registerAgentTool(createTool('open'));
    dispose();
    assert.deepEqual(events, ['register:open', 'abort']);
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, 'document', descriptor);
    }
  }
});

test('agentTool: skips registration when WebMCP is unavailable', ({ assert }) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    value: {},
    configurable: true,
    writable: true,
  });

  try {
    const dispose = registerAgentTool(createTool('open'));
    assert.equal(typeof dispose, 'function');
    dispose();
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, 'document', descriptor);
    }
  }
});

test('agentTool: maps positional arguments using the parameter list', ({ assert }) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const registered = new Map<string, AgentTool>();
  Object.defineProperty(globalThis, 'document', {
    value: {
      modelContext: {
        registerTool(tool: AgentTool, options?: { signal?: AbortSignal }) {
          registered.set(tool.name, tool);
          options?.signal?.addEventListener('abort', () => registered.delete(tool.name));
        },
      },
    },
    configurable: true,
    writable: true,
  });

  try {
    const initializers: ((this: any) => void)[] = [];
    const disposers: (() => void)[] = [];
    const context = {
      name: 'openSettings',
      access: { get: (self: any) => self.openSettings },
      addInitializer(initializer: (this: any) => void) {
        initializers.push(initializer);
      },
    };
    const element = {
      openSettings(tab: string) {
        return `open:${tab}`;
      },
      effect(callback: () => () => void) {
        disposers.push(callback());
      },
    };

    agentTool({ parameters: ['tab'] })(undefined as any, context as any);
    for (const initializer of initializers) initializer.call(element);

    const tool = registered.get('open-settings');
    assert.equal(tool?.description, 'open-settings');
    assert.equal(tool?.execute({ tab: 'general' }), 'open:general');

    for (const dispose of disposers) dispose();
    assert.equal(registered.has('open-settings'), false);
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, 'document', descriptor);
    }
  }
});
