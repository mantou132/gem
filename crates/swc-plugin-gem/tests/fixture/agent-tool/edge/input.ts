import { agentTool } from '@mantou/gem/lib/agent';

class App {
  /**
   * Delete an item
   * @param {string} id Item ID
   */
  @agentTool()
  remove(id) {}

  /**
   * Open a panel
   * @param tab Tab
   */
  @agentTool()
  open({ tab }: { tab: string }) {}

  @agentTool({ inputSchema: { type: 'object', properties: { count: { type: 'number' } } } })
  count(value: string) {}

  @agentTool()
  ping() {}

  @agentTool()
  sum(value: number) {}

  /**
   * Open an untyped panel
   * @param tab Tab
   */
  @agentTool()
  openNoType({ tab }) {}
}
