// 必须在 Gem 之前执行，用来模拟 DOM 环境
import '@mantou/gem-ssr';

import test from 'node:test';

import { type AgentTool, agentTool, registerAgentTool } from '../agent';

function createTool(name: string, description = name): AgentTool {
  return {
    name,
    description,
    inputSchema: { type: 'object', properties: {} },
    execute: () => undefined,
  };
}

test('agentTool: 优先注册到 WebMCP，用 AbortSignal 注销', ({ assert }) => {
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

test('agentTool: 没有 WebMCP 时不注册', ({ assert }) => {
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

test('agentTool: 装饰器按 parameters 映射位置参数', ({ assert }) => {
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
