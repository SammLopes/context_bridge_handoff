import { describe, it, expect } from 'vitest';
import { MergeEngine } from '../src/core/compression/merge.engine.js';
import type { HandoffSession } from '../src/types/session.js';

describe('Fase 2: MergeEngine (Reconciliação e Transição de Nós)', () => {
  const mergeEngine = new MergeEngine();

  const previousSession: HandoffSession = {
    schema_version: '1.1.0',
    session_id: 'sess-prev',
    timestamp: '2026-11-22T20:00:00.000Z',
    workspace_path: '/test/workspace',
    source_agent: 'claude',
    target_agent: 'agy',
    git: { branch: 'main', commit_sha: 'commit-1', is_dirty: false, uncommitted_files: [] },
    nodes: [
      {
        id: 'goal-auth',
        type: 'GoalNode',
        label: 'Auth feature',
        content_summary: 'JWT login',
        status: 'in_progress',
        priority: 'high',
        created_at: '2026-11-22T20:00:00.000Z',
        updated_at: '2026-11-22T20:00:00.000Z',
      },
      {
        id: 'error-db',
        type: 'ErrorNode',
        label: 'DB timeout',
        content_summary: 'Timeout no pool Postgres',
        status: 'active',
        created_at: '2026-11-22T20:00:00.000Z',
        updated_at: '2026-11-22T20:00:00.000Z',
      },
      {
        id: 'user-directive-old',
        type: 'UserNode',
        label: 'Diretiva anterior',
        content_summary: 'Focar na issue 1',
        injected_prompt: 'Foque estritamente no login',
        status: 'prioritized',
        created_at: '2026-11-22T20:00:00.000Z',
        updated_at: '2026-11-22T20:00:00.000Z',
      },
      {
        id: 'decision-jwt',
        type: 'DecisionNode',
        label: 'Uso de JWT',
        content_summary: 'JWT escolhido ao invés de sessions',
        decision: 'Adotar JWT stateless',
        rationale: 'Facilidade de escala',
        status: 'active',
        rejected_alternatives: ['Cookies stateful'],
        created_at: '2026-11-22T20:00:00.000Z',
        updated_at: '2026-11-22T20:00:00.000Z',
      },
      {
        id: 'file-auth-canonical',
        type: 'FileNode',
        label: 'src/auth.ts',
        content_summary: 'Leitura inicial do módulo de auth',
        status: 'read',
        file_path: 'src/auth.ts',
        created_at: '2026-11-22T20:00:00.000Z',
        updated_at: '2026-11-22T20:00:00.000Z',
      },
    ],
    edges: [
      {
        id: 'edge-1',
        source: 'user-directive-old',
        target: 'goal-auth',
        relation: 'OVERRIDE_FOCUS',
      },
    ],
  };

  const newSession: HandoffSession = {
    schema_version: '1.1.0',
    session_id: 'sess-new',
    timestamp: '2026-11-22T20:10:00.000Z',
    workspace_path: '/test/workspace',
    source_agent: 'agy',
    target_agent: 'claude',
    git: { branch: 'main', commit_sha: 'commit-2', is_dirty: true, uncommitted_files: ['src/auth.ts'] },
    nodes: [
      {
        id: 'goal-auth',
        type: 'GoalNode',
        label: 'Auth feature',
        content_summary: 'JWT login implementado',
        status: 'completed',
        priority: 'high',
        created_at: '2026-11-22T20:00:00.000Z',
        updated_at: '2026-11-22T20:10:00.000Z',
      },
      {
        id: 'error-db',
        type: 'ErrorNode',
        label: 'DB timeout',
        content_summary: 'Pool configurado para 20 conexões',
        status: 'resolved',
        created_at: '2026-11-22T20:00:00.000Z',
        updated_at: '2026-11-22T20:10:00.000Z',
      },
      {
        id: 'file-auth-llm-new-id',
        type: 'FileNode',
        label: 'src/auth.ts',
        content_summary: 'Módulo de auth atualizado com JWT',
        status: 'modified',
        file_path: 'src/auth.ts',
        created_at: '2026-11-22T20:10:00.000Z',
        updated_at: '2026-11-22T20:10:00.000Z',
      },
    ],
    edges: [
      {
        id: 'edge-resolved',
        source: 'error-db',
        target: 'file-auth-llm-new-id',
        relation: 'RESOLVED_IN',
      },
    ],
  };

  it('deve avançar status de GoalNode para completed e ErrorNode para resolved', () => {
    const merged = mergeEngine.reconcileGraph(previousSession, newSession);

    const goal = merged.nodes.find((n) => n.id === 'goal-auth') as any;
    expect(goal).toBeDefined();
    expect(goal.status).toBe('completed');

    const error = merged.nodes.find((n) => n.id === 'error-db') as any;
    expect(error).toBeDefined();
    expect(error.status).toBe('resolved');
  });

  it('deve purgar UserNode do ciclo anterior evitando ordens fantasmas (Artigo I)', () => {
    const merged = mergeEngine.reconcileGraph(previousSession, newSession);

    const oldUserNode = merged.nodes.find((n) => n.id === 'user-directive-old');
    expect(oldUserNode).toBeUndefined();
  });

  it('deve preservar DecisionNode histórica intacta', () => {
    const merged = mergeEngine.reconcileGraph(previousSession, newSession);

    const decision = merged.nodes.find((n) => n.id === 'decision-jwt');
    expect(decision).toBeDefined();
    expect(decision?.type).toBe('DecisionNode');
  });

  it('deve deduplicar FileNode por file_path mesmo com IDs distintos e remapear arestas para o ID canônico', () => {
    const merged = mergeEngine.reconcileGraph(previousSession, newSession);

    const authFileNodes = merged.nodes.filter(
      (n) => n.type === 'FileNode' && n.file_path === 'src/auth.ts'
    );
    expect(authFileNodes.length).toBe(1);
    expect(authFileNodes[0].id).toBe('file-auth-canonical');
    expect((authFileNodes[0] as any).status).toBe('modified');

    const edgeResolved = merged.edges.find((e) => e.id === 'edge-resolved');
    expect(edgeResolved).toBeDefined();
    expect(edgeResolved?.target).toBe('file-auth-canonical');
  });

  it('deve sanitizar arestas órfãs cujo nó de origem foi purgado', () => {
    const merged = mergeEngine.reconcileGraph(previousSession, newSession);

    const edge1 = merged.edges.find((e) => e.id === 'edge-1');
    expect(edge1).toBeUndefined();

    const edgeResolved = merged.edges.find((e) => e.id === 'edge-resolved');
    expect(edgeResolved).toBeDefined();
  });
});
