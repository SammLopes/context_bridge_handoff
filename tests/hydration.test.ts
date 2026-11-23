import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { HydrationEngine } from '../src/core/hydration/hydration.engine.js';
import type { HandoffSession } from '../src/types/session.js';

describe('Fase 4: HydrationEngine (Orçamento 45k Tokens & Markdown)', () => {
  let tmpWorkspace: string;
  let hydrationEngine: HydrationEngine;

  const sampleSession: HandoffSession = {
    schema_version: '1.1.0',
    session_id: 'test-hydration-001',
    timestamp: '2026-11-22T20:00:00.000Z',
    workspace_path: '/test/ws',
    source_agent: 'claude',
    target_agent: 'agy',
    git: {
      branch: 'main',
      commit_sha: 'a1b2c3d',
      is_dirty: true,
      uncommitted_files: ['src/core/engine.ts'],
    },
    nodes: [
      {
        id: 'user-node-1',
        type: 'UserNode',
        label: 'Diretiva Principal',
        content_summary: 'Focar na finalização da Fase 4',
        status: 'prioritized',
        injected_prompt: 'Foque estritamente na finalização da Fase 4 de hidratação.',
        created_at: '2026-11-22T20:00:00.000Z',
        updated_at: '2026-11-22T20:00:00.000Z',
      },
      {
        id: 'decision-node-1',
        type: 'DecisionNode',
        label: 'Decisão de Hydration',
        content_summary: 'Markdown formatado',
        decision: 'Injetar via .handoff_context.md',
        rationale: 'Evitar erro de ARG_MAX do terminal',
        status: 'active',
        rejected_alternatives: ['Prompt inline gigante'],
        created_at: '2026-11-22T20:00:00.000Z',
        updated_at: '2026-11-22T20:00:00.000Z',
      },
      {
        id: 'goal-node-1',
        type: 'GoalNode',
        label: 'Concluir Fase 4',
        content_summary: 'Implementação de HandoffEngine',
        status: 'in_progress',
        priority: 'high',
        created_at: '2026-11-22T20:00:00.000Z',
        updated_at: '2026-11-22T20:00:00.000Z',
      },
    ],
    edges: [],
  };

  beforeEach(() => {
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-hydration-ws-'));
    hydrationEngine = new HydrationEngine();
  });

  afterEach(() => {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  });

  it('deve gerar markdown estruturado com seções de Tiers', () => {
    const { markdown, prunedCount } = hydrationEngine.buildContextMarkdown(sampleSession);

    expect(markdown).toContain('# Context Handoff Payload (GCH)');
    expect(markdown).toContain('## 🎯 Diretivas Imperativas do Usuário');
    expect(markdown).toContain('Foque estritamente na finalização');
    expect(markdown).toContain('## ⚖️ Decisões Arquiteturais & Restrições');
    expect(markdown).toContain('## 🏁 Metas e Próximos Passos');
    expect(prunedCount).toBe(0);
  });

  it('deve gravar arquivo .handoff_context.md no workspace alvo e limpar com sucesso', async () => {
    const result = await hydrationEngine.hydrate(tmpWorkspace, sampleSession);

    expect(fs.existsSync(result.contextFilePath)).toBe(true);
    expect(result.tokenCount).toBeGreaterThan(0);
    expect(result.prunedCount).toBe(0);

    await hydrationEngine.cleanup(tmpWorkspace);
    expect(fs.existsSync(result.contextFilePath)).toBe(false);
  });
});
