import { describe, it, expect } from 'vitest';
import { TokenBudgetManager, DEFAULT_MAX_CONTEXT_TOKEN_BUDGET } from '../src/core/hydration/budget.js';
import type { AnyGraphNode } from '../src/types/nodes.js';

// Data fixa: com `new Date()`, nós criados em milissegundos diferentes trocavam de ordem no
// desempate por updated_at, e o teste de Tier 1 falhava de vez em quando.
const NOW = '2026-11-22T20:00:00.000Z';

describe('TokenBudgetManager (Lacuna 5)', () => {
  it('deve inicializar com o teto padrão expandido de 45.000 tokens', () => {
    const manager = new TokenBudgetManager();
    expect(DEFAULT_MAX_CONTEXT_TOKEN_BUDGET).toBe(45000);
  });

  it('deve priorizar nós incondicionalmente no Tier 1 (UserNode e DecisionNode ativo)', () => {
    const manager = new TokenBudgetManager(45000);

    const userNode: AnyGraphNode = {
      id: 'u1',
      type: 'UserNode',
      label: 'Diretiva do Usuário',
      content_summary: 'Foco na autenticação',
      status: 'prioritized',
      injected_prompt: 'Refatore o login',
      created_at: NOW,
      updated_at: NOW
    };

    const conceptNode: AnyGraphNode = {
      id: 'c1',
      type: 'ConceptNode',
      label: 'Conceito Secundário',
      content_summary: 'Regra antiga',
      status: 'active',
      created_at: NOW,
      updated_at: NOW
    };

    const decisionNode: AnyGraphNode = {
      id: 'd1',
      type: 'DecisionNode',
      label: 'Decisão de Arquitetura',
      content_summary: 'Uso de jose',
      status: 'active',
      decision: 'Usar jose',
      rationale: 'ESM',
      rejected_alternatives: [],
      created_at: NOW,
      updated_at: NOW
    };

    const prioritized = manager.prioritizeNodes([conceptNode, userNode, decisionNode]);
    expect(prioritized[0].id).toBe('u1');
    expect(prioritized[1].id).toBe('d1');
    expect(prioritized[2].id).toBe('c1');
  });

  it('deve manter todos os nós quando a soma estiver abaixo de 45.000 tokens', () => {
    const manager = new TokenBudgetManager(45000);
    const nodes: AnyGraphNode[] = [
      {
        id: 'f1',
        type: 'FileNode',
        label: 'src/auth.ts',
        content_summary: 'Arquivo de auth',
        status: 'modified',
        file_path: 'src/auth.ts',
        created_at: NOW,
        updated_at: NOW
      }
    ];

    const result = manager.enforceBudget(nodes);
    expect(result.isPruned).toBe(false);
    expect(result.acceptedNodes).toHaveLength(1);
    expect(result.prunedNodes).toHaveLength(0);
    expect(result.footnoteNotice).toBeUndefined();
  });
});
