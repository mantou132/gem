import { agentTool } from '@mantou/gem/lib/webmcp';

class App {
  /**
   * Open settings
   * @param tab Settings tab
   */
  @agentTool()
  openSettings(tab: 'general' | 'account') {}

  @agentTool()
  async save(input: { id: string; force?: boolean }) {}

  @agentTool({ name: 'custom', description: 'Explicit description' })
  run(count: number) {}
}
