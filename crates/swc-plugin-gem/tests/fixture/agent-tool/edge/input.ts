import { agentTool } from '@mantou/gemkit';

class App {
  /**
   * 删除条目
   * @param {string} id 条目 ID
   */
  @agentTool()
  remove(id) {}

  /**
   * 打开面板
   * @param tab 标签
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
   * 打开无类型面板
   * @param tab 标签
   */
  @agentTool()
  openNoType({ tab }) {}
}
