import { describe, it, expect, vi } from 'vitest';
import { HandoffMCPServer } from '../src/mcp/server.js';
import { HandoffEngine } from '../src/core/engine.js';
import { AdapterFactory } from '../src/adapters/adapter.factory.js';
import type { HandoffSession } from '../src/types/session.js';

describe('Fase 5: HandoffMCPServer (Model Context Protocol)', () => {
  const sampleSession: HandoffSession = {
    schema_version: '1.1.0',
    session_id: 'mcp-sess-001',
    timestamp: '2026-11-24T12:00:00.000Z',
    workspace_path: '/tmp/mcp-ws',
    source_agent: 'claude',
    target_agent: 'agy',
    nodes: [],
    edges: [],
  };

  it('deve registrar e executar os callbacks reais das 3 ferramentas MCP', async () => {
    const mockEngine = new HandoffEngine();
    const mockFactory = new AdapterFactory();

    vi.spyOn(mockEngine, 'getLatestGraph').mockResolvedValue(sampleSession);
    vi.spyOn(mockEngine, 'executeHandoff').mockResolvedValue({
      session: sampleSession,
      branchValidation: {
        isConsistent: true,
        hasBranchChanged: false,
        hasCommitChanged: false,
        currentBranch: 'main',
        currentCommit: 'abc',
        isDirty: false,
      },
      hydration: {
        contextFilePath: '/tmp/mcp-ws/.handoff_context.md',
        markdownContent: '# ctx',
        tokenCount: 120,
        prunedCount: 0,
      },
      compressionMeta: {
        providerUsed: 'gemini',
        usedFallback: false,
      },
    });

    const mcpServer = new HandoffMCPServer(mockEngine, mockFactory);
    const serverInstance = mcpServer.getServer();

    expect(serverInstance).toBeDefined();
    const registered = (serverInstance as any)._registeredTools;
    expect(registered).toBeDefined();
    expect(registered['get_latest_handoff']).toBeDefined();
    expect(registered['request_handoff']).toBeDefined();
    expect(registered['list_supported_agents']).toBeDefined();

    // 1. Executa get_latest_handoff
    const latestRes = await registered['get_latest_handoff'].handler(
      { workspacePath: '/tmp/mcp-ws' },
      {}
    );
    const latestPayload = JSON.parse(latestRes.content[0].text);
    expect(latestPayload.session_id).toBe('mcp-sess-001');

    // 2. Executa request_handoff
    const reqRes = await registered['request_handoff'].handler(
      { workspacePath: '/tmp/mcp-ws', targetAgent: 'agy', userPrompt: 'Revisar PR' },
      {}
    );
    const reqPayload = JSON.parse(reqRes.content[0].text);
    expect(reqPayload.status).toBe('success');
    expect(reqPayload.sessionId).toBe('mcp-sess-001');
    expect(reqPayload.providerUsed).toBe('gemini');
    expect(reqPayload.usedFallback).toBe(false);

    // 3. Executa list_supported_agents
    const agentsRes = await registered['list_supported_agents'].handler({}, {});
    const agentsPayload = JSON.parse(agentsRes.content[0].text);
    expect(Array.isArray(agentsPayload)).toBe(true);
    expect(agentsPayload.some((a: any) => a.name === 'claude')).toBe(true);
    expect(agentsPayload.some((a: any) => a.name === 'agy')).toBe(true);
    expect(agentsPayload.some((a: any) => a.name === 'generic')).toBe(true);
  });
});
