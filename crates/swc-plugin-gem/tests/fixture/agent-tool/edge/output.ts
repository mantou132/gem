import { agentTool } from '@mantou/gemkit';
class App {
    /**
   * 删除条目
   * @param {string} id 条目 ID
   */ @agentTool({
        "description": "删除条目",
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "条目 ID"
                }
            },
            "required": [
                "id"
            ]
        },
        "parameters": [
            "id"
        ]
    })
    remove(id) {}
    /**
   * 打开面板
   * @param tab 标签
   */ @agentTool({
        "description": "打开面板",
        "inputSchema": {
            "type": "object",
            "properties": {
                "tab": {
                    "type": "string",
                    "description": "标签"
                }
            },
            "required": [
                "tab"
            ]
        }
    })
    open({ tab }: {
        tab: string;
    }) {}
    @agentTool({
        inputSchema: {
            type: 'object',
            properties: {
                count: {
                    type: 'number'
                }
            }
        },
        "parameters": [
            "value"
        ]
    })
    count(value: string) {}
    @agentTool({})
    ping() {}
    @agentTool({
        "inputSchema": {
            "type": "object",
            "properties": {
                "value": {
                    "type": "number"
                }
            },
            "required": [
                "value"
            ]
        },
        "parameters": [
            "value"
        ]
    })
    sum(value: number) {}
    /**
   * 打开无类型面板
   * @param tab 标签
   */ @agentTool({
        "description": "打开无类型面板",
        "inputSchema": {
            "type": "object",
            "properties": {
                "tab": {
                    "description": "标签"
                }
            },
            "required": [
                "tab"
            ]
        }
    })
    openNoType({ tab }) {}
}
