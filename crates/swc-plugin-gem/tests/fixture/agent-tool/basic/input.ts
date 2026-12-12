import { agentTool } from '@mantou/gemkit';

class App {
  /**
   * 打开设置
   * @param tab 设置标签
   */
  @agentTool()
  openSettings(tab: 'general' | 'account') {}

  @agentTool()
  async save(input: { id: string; force?: boolean }) {}

  @agentTool({ name: 'custom', description: '显式描述' })
  run(count: number) {}
}
