import { agentTool } from '@mantou/gem/lib/webmcp';
class App {
    /**
   * Delete an item
   * @param {string} id Item ID
   */ @agentTool({
        "description": "Delete an item",
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "Item ID"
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
   * Open a panel
   * @param tab Tab
   */ @agentTool({
        "description": "Open a panel",
        "inputSchema": {
            "type": "object",
            "properties": {
                "tab": {
                    "type": "string",
                    "description": "Tab"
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
        }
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
   * Open an untyped panel
   * @param tab Tab
   */ @agentTool({
        "description": "Open an untyped panel",
        "inputSchema": {
            "type": "object",
            "properties": {
                "tab": {
                    "description": "Tab"
                }
            },
            "required": [
                "tab"
            ]
        }
    })
    openNoType({ tab }) {}
}
