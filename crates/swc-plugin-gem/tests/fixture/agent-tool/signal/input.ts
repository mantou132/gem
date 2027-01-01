import { agentTool } from '@mantou/gem/lib/webmcp';

class App {
  @agentTool({ signal: true, annotations: { readOnlyHint: true } })
  async wait(id: string, signal: AbortSignal) {}

  @agentTool({ signal: true })
  async inspect(input: { id: string }, signal: AbortSignal) {}

  @agentTool({ signal: true })
  async noInput(signal: AbortSignal) {}

  @agentTool({ signal: true, inputSchema: { type: 'object' } })
  async manual(id: string, signal: AbortSignal) {}

  @agentTool({ signal: false })
  legacy(signal: string) {}

  /**
   * Read a panel
   * @param {string} tab Panel tab
   * @param signal Cancellation signal
   */
  @agentTool({ signal: true })
  async readPanel({ tab }, signal: AbortSignal) {}
}
