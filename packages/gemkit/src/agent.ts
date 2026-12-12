import { camelToKebabCase, type GemElement } from '@mantou/gem';

/** WebMCP 工具描述，字段和 `document.modelContext.registerTool` 的参数一致 */
export interface AgentTool {
  name: string;
  description: string;
  /** JSON Schema，顶层是 object */
  inputSchema: Record<string, unknown>;
  execute: (input: unknown) => unknown;
}

export interface AgentToolOptions {
  /** 默认取方法名，camelCase 转 kebab-case */
  name?: string;
  /** 默认取 JSDoc 摘要；没有时回退为 name */
  description?: string;
  /** 默认由 SWC 从参数类型生成；运行时回退为宽松的 object schema */
  inputSchema?: Record<string, unknown>;
  /** @internal SWC 注入，用于把工具入参映射到方法的位置参数 */
  parameters?: string[];
}

interface ModelContext {
  registerTool: (tool: AgentTool, options: { signal: AbortSignal }) => void;
}

const isDev = () => typeof process === 'undefined' || process.env.NODE_ENV !== 'production';

/** 注册工具，返回注销函数；没有 WebMCP 时不做任何事 */
export function registerAgentTool(tool: AgentTool): () => void {
  if (typeof document === 'undefined') return () => {};
  const context = (document as Document & { modelContext?: ModelContext }).modelContext;
  if (!context?.registerTool) return () => {};

  const controller = new AbortController();
  try {
    context.registerTool(tool, { signal: controller.signal });
  } catch (err) {
    if (isDev()) console.warn(`gemkit: failed to register agent tool "${tool.name}"`, err);
    return () => {};
  }
  return () => controller.abort();
}

/**
 * 把一个方法注册为 WebMCP 工具，元素挂载时注册，卸载时注销
 *
 * 方法只有一个对象参数时，直接接收工具入参；否则按参数名从工具入参中取值。
 *
 * @example
 * ```ts
 * // JSDoc 写在方法上，SWC 会把它补进工具描述
 * @agentTool()
 * openSettings(tab: 'general' | 'account') {}
 * ```
 */
export function agentTool(options: AgentToolOptions = {}) {
  return <T extends GemElement, A extends unknown[]>(
    _: (this: T, ...args: A) => unknown,
    context: ClassMethodDecoratorContext<T, (this: T, ...args: A) => unknown>,
  ) => {
    const methodName = String(context.name).replace(/^#/, '');
    context.addInitializer(function (this: T) {
      this.effect(() => {
        const name = options.name || camelToKebabCase(methodName);
        const tool: AgentTool = {
          name,
          description: options.description || name,
          inputSchema: options.inputSchema ?? { type: 'object', properties: {} },
          execute: (input) => {
            const method = context.access.get.call(this, this) as (this: T, ...args: A) => unknown;
            const args = options.parameters
              ? options.parameters.map((key) => (input as Record<string, unknown> | undefined)?.[key])
              : [input];
            return method.apply(this, args as A);
          },
        };
        return registerAgentTool(tool);
      });
    });
  };
}
