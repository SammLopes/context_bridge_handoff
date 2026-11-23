import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { HandoffEngine } from '../src/core/engine.js';
import { AdapterFactory } from '../src/adapters/adapter.factory.js';
import { GitService } from '../src/core/git.js';
import { SemanticCompressionEngine } from '../src/core/compression/compression.engine.js';
import { SessionStore } from '../src/core/storage/session.store.js';
import { HydrationEngine } from '../src/core/hydration/hydration.engine.js';
import { ProcessSupervisor } from '../src/core/execution/supervisor.js';
import type { HandoffSession } from '../src/types/session.js';

describe('Fase 4: HandoffEngine (Orquestração Central e Facade)', () => {
  let tmpWorkspace: string;
  let engine: HandoffEngine;

  const mockSession: HandoffSession = {
    schema_version: '1.1.0',
    session_id: 'engine-session-abc',
    timestamp: '2026-11-22T20:00:00.000Z',
    workspace_path: '/tmp/ws',
    source_agent: 'claude',
    target_agent: 'agy',
    git: {
      branch: 'main',
      commit_sha: '1111111',
      is_dirty: false,
      uncommitted_files: [],
    },
    nodes: [],
    edges: [],
  };

  beforeEach(() => {
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-engine-ws-'));

    const adapterFactory = new AdapterFactory();
    const gitService = new GitService();
    vi.spyOn(gitService, 'validateBranchConsistency').mockResolvedValue({
      isConsistent: true,
      hasBranchChanged: false,
      hasCommitChanged: false,
      currentBranch: 'main',
      currentCommit: '1111111',
      isDirty: false,
    });

    const compressionEngine = new SemanticCompressionEngine();
    vi.spyOn(compressionEngine, 'compress').mockResolvedValue(mockSession);
    vi.spyOn(compressionEngine, 'merge').mockResolvedValue(mockSession);

    const sessionStore = new SessionStore();
    const hydrationEngine = new HydrationEngine();
    const supervisor = new ProcessSupervisor();

    engine = new HandoffEngine(
      adapterFactory,
      gitService,
      compressionEngine,
      sessionStore,
      hydrationEngine,
      supervisor
    );
  });

  afterEach(() => {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  });

  it('deve executar o pipeline de handoff de ponta a ponta sem spawn', async () => {
    const result = await engine.executeHandoff(
      {
        workspacePath: tmpWorkspace,
        targetAgent: 'generic',
        sourceAgent: 'generic',
        userPrompt: 'Instrução do operador humano',
      },
      false
    );

    expect(result.session).toBeDefined();
    expect(result.branchValidation.isConsistent).toBe(true);
    expect(result.hydration.contextFilePath).toContain('.handoff_context.md');
    expect(fs.existsSync(result.hydration.contextFilePath)).toBe(true);

    // Deve ter injetado o UserNode com a diretiva
    const userNode = result.session.nodes.find((n) => n.type === 'UserNode');
    expect(userNode).toBeDefined();

    // Deve ter persistido no SessionStore
    const saved = await engine.getLatestGraph(tmpWorkspace);
    expect(saved).not.toBeNull();
  });

  it('deve bloquear a execução em caso de divergência se strictGit for true', async () => {
    // @ts-expect-error accessing private gitService for mock
    vi.spyOn(engine.gitService, 'validateBranchConsistency').mockResolvedValue({
      isConsistent: false,
      hasBranchChanged: true,
      hasCommitChanged: true,
      currentBranch: 'feature',
      previousBranch: 'main',
      currentCommit: '2222222',
      warningMessage: 'Branch drift detectado',
      isDirty: true,
    });

    await expect(
      engine.executeHandoff(
        {
          workspacePath: tmpWorkspace,
          targetAgent: 'generic',
          strictGit: true,
        },
        false
      )
    ).rejects.toThrow('[Strict Git]');
  });
});
