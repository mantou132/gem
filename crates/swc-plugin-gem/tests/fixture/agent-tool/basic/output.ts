import { agentTool } from '@mantou/gemkit';
class App {
    /**
   * 打开设置
   * @param tab 设置标签
   */ @agentTool({
        "description": "打开设置",
        "inputSchema": {
            "type": "object",
            "properties": {
                "tab": {
                    "type": "string",
                    "enum": [
                        "general",
                        "account"
                    ],
                    "description": "设置标签"
                }
            },
            "required": [
                "tab"
            ]
        },
        "parameters": [
            "tab"
        ]
    })
    openSettings(tab: 'general' | 'account') {}
    @agentTool({
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string"
                },
                "force": {
                    "type": "boolean"
                }
            },
            "required": [
                "id"
            ]
        }
    })
    async save(input: {
        id: string;
        force?: boolean;
    }) {}
    @agentTool({
        name: 'custom',
        description: '显式描述',
        "inputSchema": {
            "type": "object",
            "properties": {
                "count": {
                    "type": "number"
                }
            },
            "required": [
                "count"
            ]
        },
        "parameters": [
            "count"
        ]
    })
    run(count: number) {}
}
