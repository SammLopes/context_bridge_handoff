import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HandoffCLI } from '../src/cli/index.js';
import { HandoffEngine } from '../src/core/engine.js';
import { AdapterFactory } from '../src/adapters/adapter.factory.js';
import { InteractiveTUI } from '../src/cli/ui.js';
import { LayeredCredentialProvider } from '../src/security/credentials.provider.js';

describe('Fase 5: HandoffCLI & TUI (Hardening)', () => {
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

  it('handoff clean deve remover apenas o artefato efêmero por padrão e exigir --all para apagar o histórico', async () => {
    const cleanTransientSpy = vi.spyOn(mockEngine, 'cleanTransient').mockResolvedValue();
    const clearSessionSpy = vi.spyOn(mockEngine, 'clearSession').mockResolvedValue();

    await cli.run(['node', 'handoff', 'clean', '-w', '/tmp/test']);
    expect(cleanTransientSpy).toHaveBeenCalledWith('/tmp/test');
    expect(clearSessionSpy).not.toHaveBeenCalled();

    cleanTransientSpy.mockClear();
    clearSessionSpy.mockClear();

    const cliAll = new HandoffCLI(mockEngine, new AdapterFactory(), mockTui, mockCreds);
    await cliAll.run(['node', 'handoff', 'clean', '-w', '/tmp/test', '--all']);
    expect(clearSessionSpy).toHaveBeenCalledWith('/tmp/test');
    expect(cleanTransientSpy).not.toHaveBeenCalled();
  });

  it('fluxo interativo deve alertar branch drift, curar nós, renderizar sucesso ANTES do spawn e suportar loop reverso', async () => {
    const callOrder: string[] = [];

    const mockSession = {
      schema_version: '1.1.0' as const,
      session_id: 'interactive-sess-1',
      timestamp: '2026-11-24T12:00:00.000Z',
      workspace_path: '/tmp/test',
      source_agent: 'claude',
      target_agent: 'agy',
      nodes: [
        {
          id: 'goal-1',
          type: 'GoalNode' as const,
          label: 'Meta 1',
          content_summary: 'Resumo',
          status: 'in_progress' as const,
          priority: 'high' as const,
          created_at: '2026-11-24T12:00:00.000Z',
          updated_at: '2026-11-24T12:00:00.000Z',
        },
      ],
      edges: [],
    };

    vi.spyOn(mockTui, 'renderIntro').mockImplementation(() => {});
    vi.spyOn(mockTui, 'renderOutro').mockImplementation(() => {});
    vi.spyOn(mockTui, 'promptUserDirective').mockResolvedValue('Diretiva teste');
    const warnSpy = vi.spyOn(mockTui, 'warnBranchDrift').mockImplementation(async () => {
      callOrder.push('warnBranchDrift');
      return true;
    });
    const curateSpy = vi.spyOn(mockTui, 'curateNodes').mockImplementation(async (nodes) => {
      callOrder.push('curateNodes');
      return nodes;
    });
    const successSpy = vi.spyOn(mockTui, 'renderSuccess').mockImplementation(() => {
      callOrder.push('renderSuccess');
    });
    vi.spyOn(mockTui, 'promptLoopReturn').mockResolvedValue(false);

    vi.spyOn(mockEngine, 'prepareHandoff').mockResolvedValue({
      workspacePath: '/tmp/test',
      sourceAgent: 'claude',
      targetAgent: 'agy',
      session: mockSession,
      branchValidation: {
        isConsistent: false,
        hasBranchChanged: true,
        hasCommitChanged: true,
        currentBranch: 'feat/new',
        previousBranch: 'main',
        currentCommit: '222',
        isDirty: false,
      },
      compressionMeta: { providerUsed: 'gemini', usedFallback: false },
    });

    vi.spyOn(mockEngine, 'commitAndHydrate').mockResolvedValue({
      session: mockSession,
      hydration: {
        contextFilePath: '/tmp/test/.handoff_context.md',
        markdownContent: '# ctx',
        tokenCount: 50,
        prunedCount: 0,
      },
    });

    const launchSpy = vi.spyOn(mockEngine, 'launchAgent').mockImplementation(() => {
      callOrder.push('launchAgent');
      return {
        childProcess: {} as any,
        supervisorPromise: Promise.resolve(0),
      };
    });

    await cli.run(['node', 'handoff', 'agy', '-w', '/tmp/test']);

    expect(warnSpy).toHaveBeenCalledWith('feat/new', 'main');
    expect(curateSpy).toHaveBeenCalled();
    expect(successSpy).toHaveBeenCalled();
    expect(launchSpy).toHaveBeenCalled();
    expect(callOrder).toEqual(['warnBranchDrift', 'curateNodes', 'renderSuccess', 'launchAgent']);
  });
});
