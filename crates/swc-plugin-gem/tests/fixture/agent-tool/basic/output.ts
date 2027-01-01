import { agentTool } from '@mantou/gem/lib/webmcp';
class App {
    /**
   * Open settings
   * @param tab Settings tab
   */ @agentTool({
        "description": "Open settings",
        "inputSchema": {
            "type": "object",
            "properties": {
                "tab": {
                    "type": "string",
                    "enum": [
                        "general",
                        "account"
                    ],
                    "description": "Settings tab"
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
        description: 'Explicit description',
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
