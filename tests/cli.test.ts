import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HandoffCLI } from '../src/cli/index.js';
import { HandoffEngine } from '../src/core/engine.js';
import { AdapterFactory } from '../src/adapters/adapter.factory.js';
import { InteractiveTUI } from '../src/cli/ui.js';
import { LayeredCredentialProvider } from '../src/security/credentials.provider.js';

describe('Fase 5: HandoffCLI & TUI', () => {
  let cli: HandoffCLI;
  let mockEngine: HandoffEngine;
  let mockTui: InteractiveTUI;
  let mockCreds: LayeredCredentialProvider;

  beforeEach(() => {
    mockEngine = new HandoffEngine();
    mockTui = new InteractiveTUI();
    mockCreds = new LayeredCredentialProvider();

    vi.spyOn(mockEngine, 'executeHandoff').mockResolvedValue({
      session: {
        schema_version: '1.1.0',
        session_id: 'test-cli-sess',
        timestamp: '2026-11-22T20:00:00.000Z',
        workspace_path: '/tmp/test',
        source_agent: 'claude',
        target_agent: 'agy',
        nodes: [],
        edges: [],
      },
      branchValidation: {
        isConsistent: true,
        hasBranchChanged: false,
        hasCommitChanged: false,
        currentBranch: 'main',
        currentCommit: '111',
        isDirty: false,
      },
      hydration: {
        contextFilePath: '/tmp/test/.handoff_context.md',
        markdownContent: '# Context',
        tokenCount: 150,
        prunedCount: 0,
      },
    });

    cli = new HandoffCLI(mockEngine, new AdapterFactory(), mockTui, mockCreds);
  });

  it('deve registrar os subcomandos status, config, mcp e clean', () => {
    const program = cli.getProgram();
    const commandNames = program.commands.map((c) => c.name());

    expect(commandNames).toContain('status');
    expect(commandNames).toContain('config');
    expect(commandNames).toContain('mcp');
    expect(commandNames).toContain('clean');
  });

  it('deve delegar a transição não-interativa (--yes) para o HandoffEngine', async () => {
    await cli.run(['node', 'handoff', 'agy', '--yes', '--prompt', 'Minha diretiva']);

    expect(mockEngine.executeHandoff).toHaveBeenCalledWith(
      expect.objectContaining({
        targetAgent: 'agy',
        userPrompt: 'Minha diretiva',
      }),
      true
    );
  });
});
