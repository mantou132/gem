import { customElement } from '../lib/decorators';
import { GemElement } from '../lib/element';
import { type AgentTool, agentTool, registerAgentTool } from '../lib/webmcp';
import { expect, nextFrame } from './utils';

const tools = new Map<string, AgentTool>();
const inputSchema = { type: 'object', properties: { id: { type: 'string' } } };
const annotations = { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false };

@customElement('gem-webmcp-test')
class ToolElement extends GemElement {
  @agentTool({ parameters: ['id'] })
  legacy(id: string, ...rest: unknown[]) {
    return [id, ...rest];
  }

  @agentTool({ signal: true, parameters: ['id'], inputSchema, annotations })
  #wait(id: string, signal: AbortSignal) {
    return { id, signal };
  }

  @agentTool({ signal: true, inputSchema })
  objectInput(input: { id: string }, signal: AbortSignal) {
    return { input, signal };
  }

  @agentTool({ signal: true, parameters: [] })
  signalOnly(signal: AbortSignal) {
    return signal;
  }
}

describe('WebMCP tools', () => {
  let descriptor: PropertyDescriptor | undefined;
  let el: ToolElement;

  beforeEach(() => {
    descriptor = Object.getOwnPropertyDescriptor(document, 'modelContext');
    Object.defineProperty(document, 'modelContext', {
      configurable: true,
      value: {
        registerTool(tool: AgentTool, { signal }: { signal: AbortSignal }) {
          tools.set(tool.name, tool);
          signal.addEventListener('abort', () => tools.delete(tool.name));
          return Promise.resolve();
        },
      },
    });
    el = new ToolElement();
  });

  afterEach(() => {
    el.remove();
    tools.clear();
    if (descriptor) Object.defineProperty(document, 'modelContext', descriptor);
    else Reflect.deleteProperty(document, 'modelContext');
  });

  it('preserves legacy arguments, annotations and explicit schema on mounted tools', async () => {
    expect(tools.size).to.equal(0);
    document.body.append(el);
    await nextFrame();
    expect(tools.get('legacy')!.execute({ id: 'legacy' })).to.eql(['legacy']);
    const tool = tools.get('wait')!;
    expect(tool.inputSchema).to.equal(inputSchema);
    expect(tool.annotations).to.equal(annotations);
    expect((tool.execute({ id: 'x' }) as { id: string }).id).to.equal('x');

    const result = tools.get('object-input')!.execute({ id: 'object' }) as {
      input: { id: string };
      signal: AbortSignal;
    };
    expect(result.input).to.eql({ id: 'object' });
    expect(result.signal).to.be.instanceOf(AbortSignal);
    expect(tools.get('signal-only')!.execute({})).to.be.instanceOf(AbortSignal);
  });

  it('combines invocation cancellation with element lifetime and rejects stale executions', async () => {
    document.body.append(el);
    await nextFrame();
    const tool = tools.get('wait')!;
    const caller = new AbortController();
    const a = tool.execute({ id: 'a' }, { signal: caller.signal }) as { signal: AbortSignal };
    const b = tool.execute({ id: 'b' }) as { signal: AbortSignal };
    expect(a.signal.aborted).to.equal(false);
    caller.abort('canceled');
    expect(a.signal.reason).to.equal('canceled');
    expect(b.signal.aborted).to.equal(false);

    el.remove();
    expect(tools.has('wait')).to.equal(false);
    expect(b.signal.aborted).to.equal(true);
    expect(() => tool.execute({ id: 'stale' })).to.throw();
    document.body.append(el);
    await nextFrame();
    expect(tools.get('wait')).not.to.equal(tool);
  });

  it('manually registers and unregisters a tool', () => {
    const dispose = registerAgentTool({
      name: 'manual',
      description: '',
      inputSchema,
      execute: (_input, context) => context!.signal,
    });
    const tool = tools.get('manual')!;
    const signal = tool.execute({}) as AbortSignal;
    expect(signal).to.be.instanceOf(AbortSignal);
    expect(signal.aborted).to.equal(false);
    dispose();
    expect(tools.has('manual')).to.equal(false);
    expect(signal.aborted).to.equal(true);
  });

  it('skips manual registration when WebMCP is unavailable', () => {
    Object.defineProperty(document, 'modelContext', { configurable: true, value: undefined });
    const dispose = registerAgentTool({
      name: 'unsupported',
      description: '',
      inputSchema,
      execute: () => null,
    });
    dispose();
    expect(tools.size).to.equal(0);
  });

  it('handles a native registration promise rejection and aborts that lifetime', async () => {
    let registrationSignal: AbortSignal | undefined;
    const oldWarn = console.warn;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => warnings.push(args);
    Object.defineProperty(document, 'modelContext', {
      configurable: true,
      value: {
        registerTool(_: AgentTool, { signal }: { signal: AbortSignal }) {
          registrationSignal = signal;
          return Promise.reject(new Error('duplicate tool'));
        },
      },
    });
    try {
      const dispose = registerAgentTool({
        name: 'duplicate',
        description: '',
        inputSchema,
        execute: () => null,
      });
      await Promise.resolve();
      expect(registrationSignal!.aborted).to.equal(true);
      expect(warnings.length).to.equal(1);
      dispose();
    } finally {
      console.warn = oldWarn;
    }
  });
});
