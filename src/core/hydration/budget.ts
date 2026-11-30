import type { AnyGraphNode, BaseNode } from '../../types/nodes.js';

/**
 * Orçamento Máximo Padrão Expandido (ADR 002 Refinada).
 * 45.000 tokens (~180.000 caracteres de segurança) para permitir
 * histórico denso de múltiplos saltos com modelos modernos (Sonnet 200k, Gemini 1M-2M).
 */
export const DEFAULT_MAX_CONTEXT_TOKEN_BUDGET = 45000;

export interface PrunedBudgetResult {
  acceptedNodes: AnyGraphNode[];
  prunedNodes: AnyGraphNode[];
  estimatedTotalTokens: number;
  isPruned: boolean;
  footnoteNotice?: string;
}

export class TokenBudgetManager {
  private readonly maxBudget: number;

  constructor(maxBudget: number = DEFAULT_MAX_CONTEXT_TOKEN_BUDGET) {
    this.maxBudget = maxBudget;
  }

  public get maxTokens(): number {
    return this.maxBudget;
  }

  /**
   * Estima quantidade aproximada de tokens para um nó ou string (regra heurística ~4 caracteres por token).
   */
  public estimateTokens(content: string): number {
    return Math.ceil(content.length / 4);
  }

  /**
   * Ordena os nós por relevância determinística (4 Tiers da ADR 002).
   */
  public prioritizeNodes(nodes: AnyGraphNode[]): AnyGraphNode[] {
    return [...nodes].sort((a, b) => {
      const tierA = this.getNodeTier(a);
      const tierB = this.getNodeTier(b);
      if (tierA !== tierB) {
        return tierA - tierB; // Menor número = maior prioridade
      }
      // Desempate por timestamp decrescente
      return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
    });
  }

  /**
   * Aplica a política de corte caso a soma estimada ultrapasse o teto configurado (ex: 45.000 tokens).
   */
  public enforceBudget(nodes: AnyGraphNode[]): PrunedBudgetResult {
    const sorted = this.prioritizeNodes(nodes);
    const acceptedNodes: AnyGraphNode[] = [];
    const prunedNodes: AnyGraphNode[] = [];
    let accumulatedTokens = 0;

    for (const node of sorted) {
      const nodeText = `${node.label} ${node.content_summary} ${JSON.stringify(node)}`;
      const nodeTokens = this.estimateTokens(nodeText);

      // Tier 1 (UserNode e DecisionNode ativos) nunca é podado incondicionalmente
      const tier = this.getNodeTier(node);
      const isUnconditional = tier === 1;

      if (isUnconditional || accumulatedTokens + nodeTokens <= this.maxBudget) {
        acceptedNodes.push(node);
        accumulatedTokens += nodeTokens;
      } else {
        prunedNodes.push(node);
      }
    }

    const isPruned = prunedNodes.length > 0;
    const footnoteNotice = isPruned
      ? `\n> ⚠️ **Aviso de Poda Contextual:** ${prunedNodes.length} nós de menor prioridade foram omitidos para respeitar o teto estrito de ${this.maxBudget.toLocaleString('pt-BR')} tokens (ADR 002).`
      : undefined;

    return {
      acceptedNodes,
      prunedNodes,
      estimatedTotalTokens: accumulatedTokens,
      isPruned,
      footnoteNotice
    };
  }

  /**
   * Classifica o nó em uma das 4 faixas de relevância:
   * Tier 1: UserNode (diretiva humana) e DecisionNode ativos
   * Tier 2: GoalNode (alta prioridade / em progresso)
   * Tier 3: ErrorNode ativos e FileNode modificados
   * Tier 4: ConceptNode e FileNode apenas lidos (passíveis de poda)
   */
  private getNodeTier(node: AnyGraphNode): number {
    switch (node.type) {
      case 'UserNode':
        return 1;
      case 'DecisionNode':
        return node.status === 'active' ? 1 : 4;
      case 'GoalNode':
        return node.priority === 'high' || node.status === 'in_progress' ? 2 : 3;
      case 'ErrorNode':
        return node.status === 'active' ? 3 : 4;
      case 'FileNode':
        return node.status === 'modified' ? 3 : 4;
      case 'ConceptNode':
      default:
        return 4;
    }
  }
}
