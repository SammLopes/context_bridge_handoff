import fs from 'node:fs';
import path from 'node:path';
import type { HandoffSession } from '../../types/session.js';
import type {
  UserNode,
  DecisionNode,
  GoalNode,
  FileNode,
  ErrorNode,
  ConceptNode,
} from '../../types/nodes.js';
import { TokenBudgetManager } from './budget.js';

export interface HydrationResult {
  contextFilePath: string;
  markdownContent: string;
  tokenCount: number;
  prunedCount: number;
}

export class HydrationEngine {
  constructor(private readonly budgetManager: TokenBudgetManager = new TokenBudgetManager()) {}

  /**
   * Compila o payload estruturado em Markdown respeitando deterministamente
   * o limite estrito de tokens configurado no TokenBudgetManager (ADR 002 e Artigo II).
   */
  public buildContextMarkdown(session: HandoffSession): { markdown: string; prunedCount: number } {
    const { acceptedNodes, prunedNodes, footnoteNotice } = this.budgetManager.enforceBudget(session.nodes);

    const acceptedById = new Map(acceptedNodes.map((n) => [n.id, n]));
    const userNodes = acceptedNodes.filter((n) => n.type === 'UserNode') as UserNode[];
    const decisionNodes = acceptedNodes.filter((n) => n.type === 'DecisionNode') as DecisionNode[];
    const goalNodes = acceptedNodes.filter((n) => n.type === 'GoalNode') as GoalNode[];
    const fileNodes = acceptedNodes.filter((n) => n.type === 'FileNode') as FileNode[];
    const errorNodes = acceptedNodes.filter((n) => n.type === 'ErrorNode') as ErrorNode[];
    const conceptNodes = acceptedNodes.filter((n) => n.type === 'ConceptNode') as ConceptNode[];

    const lines: string[] = [];

    lines.push('# Context Handoff Payload (GCH)');
    lines.push(`> **Origem:** ${session.source_agent} ➔ **Destino:** ${session.target_agent}`);
    lines.push(`> **Timestamp:** ${session.timestamp} | **Sessão ID:** \`${session.session_id}\``);
    if (session.git) {
      lines.push(
        `> **Git Branch:** \`${session.git.branch}\` | **Commit:** \`${session.git.commit_sha}\` | **Dirty:** ${session.git.is_dirty ? 'Sim' : 'Não'}`
      );
    }
    lines.push('');

    // Tier 1: UserNode
    if (userNodes.length > 0) {
      lines.push('## 🎯 Diretivas Imperativas do Usuário');
      for (const un of userNodes) {
        lines.push(`- **${un.label}:** ${un.injected_prompt}`);
      }
      lines.push('');
    }

    // Tier 1: DecisionNode
    if (decisionNodes.length > 0) {
      lines.push('## ⚖️ Decisões Arquiteturais & Restrições');
      for (const dn of decisionNodes) {
        lines.push(`### ${dn.label} (${dn.status})`);
        lines.push(`- **Decisão:** ${dn.decision}`);
        lines.push(`- **Motivação:** ${dn.rationale}`);
        if (dn.rejected_alternatives && dn.rejected_alternatives.length > 0) {
          lines.push(`- **Alternativas Rejeitadas:** ${dn.rejected_alternatives.join(', ')}`);
        }
      }
      lines.push('');
    }

    // Tier 2: GoalNode
    if (goalNodes.length > 0) {
      lines.push('## 🏁 Metas e Próximos Passos');
      for (const gn of goalNodes) {
        const icon = gn.status === 'completed' ? '✅' : gn.status === 'in_progress' ? '🔄' : '⏳';
        lines.push(`- ${icon} **[${gn.priority.toUpperCase()}] ${gn.label}** (${gn.status}): ${gn.content_summary}`);
      }
      lines.push('');
    }

    // Tier 3: FileNode
    if (fileNodes.length > 0) {
      lines.push('## 📁 Arquivos Críticos & Modificações');
      for (const fn of fileNodes) {
        lines.push(`- **\`${fn.file_path}\`** (${fn.status}): ${fn.content_summary}`);
      }
      lines.push('');
    }

    // Tier 3: ErrorNode
    if (errorNodes.length > 0) {
      lines.push('## ⚠️ Erros Conhecidos & Diagnósticos');
      for (const en of errorNodes) {
        lines.push(`- **${en.label}** (${en.status}): ${en.content_summary}`);
        if (en.error_message) {
          lines.push(`  - *Detalhe:* \`${en.error_message}\``);
        }
      }
      lines.push('');
    }

    // Tier 4: ConceptNode
    if (conceptNodes.length > 0) {
      lines.push('## 💡 Conceitos e Arquitetura');
      for (const cn of conceptNodes) {
        lines.push(`- **${cn.label}:** ${cn.content_summary}`);
      }
      lines.push('');
    }

    // Relações Causais (Arestas) entre nós aceitos pelo orçamento
    const activeEdges = (session.edges || []).filter(
      (edge) => acceptedById.has(edge.source) && acceptedById.has(edge.target)
    );
    if (activeEdges.length > 0) {
      lines.push('## 🔗 Relações Causais (Arestas)');
      for (const edge of activeEdges) {
        const sourceNode = acceptedById.get(edge.source)!;
        const targetNode = acceptedById.get(edge.target)!;
        lines.push(
          `- \`${edge.source}\` (${sourceNode.label}) --[**${edge.relation}**]--> \`${edge.target}\` (${targetNode.label})`
        );
      }
      lines.push('');
    }

    if (prunedNodes.length > 0 && footnoteNotice) {
      lines.push('---');
      lines.push(footnoteNotice.trim());
    }

    return {
      markdown: lines.join('\n'),
      prunedCount: prunedNodes.length,
    };
  }

  /**
   * Grava o arquivo de contexto Markdown no workspace alvo.
   */
  public async hydrate(workspacePath: string, session: HandoffSession): Promise<HydrationResult> {
    const { markdown, prunedCount } = this.buildContextMarkdown(session);
    const contextFilePath = path.join(workspacePath, '.handoff_context.md');

    fs.writeFileSync(contextFilePath, markdown, { mode: 0o600 });
    const tokenCount = this.budgetManager.estimateTokens(markdown);

    return {
      contextFilePath,
      markdownContent: markdown,
      tokenCount,
      prunedCount,
    };
  }

  /**
   * Remove o arquivo temporário .handoff_context.md do workspace.
   */
  public async cleanup(workspacePath: string): Promise<void> {
    const contextFilePath = path.join(workspacePath, '.handoff_context.md');
    if (fs.existsSync(contextFilePath)) {
      fs.unlinkSync(contextFilePath);
    }
  }
}
