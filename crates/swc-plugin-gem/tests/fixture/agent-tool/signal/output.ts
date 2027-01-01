import { agentTool } from '@mantou/gem/lib/webmcp';
class App {
    @agentTool({
        signal: true,
        annotations: {
            readOnlyHint: true
        },
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string"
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
    async wait(id: string, signal: AbortSignal) {}
    @agentTool({
        signal: true,
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string"
                }
            },
            "required": [
                "id"
            ]
        }
    })
    async inspect(input: {
        id: string;
    }, signal: AbortSignal) {}
    @agentTool({
        signal: true,
        "parameters": []
    })
    async noInput(signal: AbortSignal) {}
    @agentTool({
        signal: true,
        inputSchema: {
            type: 'object'
        },
        "parameters": [
            "id"
        ]
    })
    async manual(id: string, signal: AbortSignal) {}
    @agentTool({
        signal: false,
        "inputSchema": {
            "type": "object",
            "properties": {
                "signal": {
                    "type": "string"
                }
            },
            "required": [
                "signal"
            ]
        },
        "parameters": [
            "signal"
        ]
    })
    legacy(signal: string) {}
    /**
   * Read a panel
   * @param {string} tab Panel tab
   * @param signal Cancellation signal
   */ @agentTool({
        signal: true,
        "description": "Read a panel",
        "inputSchema": {
            "type": "object",
            "properties": {
                "tab": {
                    "type": "string",
                    "description": "Panel tab"
                }
            },
            "required": [
                "tab"
            ]
        }
    })
    async readPanel({ tab }, signal: AbortSignal) {}
}
