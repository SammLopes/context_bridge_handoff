import { describe, it, expect, vi } from 'vitest';
import { HandoffMCPServer } from '../src/mcp/server.js';
import { HandoffEngine } from '../src/core/engine.js';
import { AdapterFactory } from '../src/adapters/adapter.factory.js';

describe('Fase 5: HandoffMCPServer (Model Context Protocol)', () => {
  it('deve instanciar o servidor MCP e registrar as tools get_latest_handoff, request_handoff e list_supported_agents', () => {
    const mockEngine = new HandoffEngine();
    const mockFactory = new AdapterFactory();

    const mcpServer = new HandoffMCPServer(mockEngine, mockFactory);
    const serverInstance = mcpServer.getServer();

    expect(serverInstance).toBeDefined();
    // @ts-expect-error accessing registered tools
    const registered = (serverInstance as any)._registeredTools;
    expect(registered).toBeDefined();
    expect(registered['get_latest_handoff']).toBeDefined();
    expect(registered['request_handoff']).toBeDefined();
    expect(registered['list_supported_agents']).toBeDefined();
  });
});
