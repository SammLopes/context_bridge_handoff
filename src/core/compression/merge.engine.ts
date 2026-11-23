import type { HandoffSession } from '../../types/session.js';
import type { AnyGraphNode, GoalNode, ErrorNode, FileNode } from '../../types/nodes.js';
import type { GraphEdge } from '../../types/edges.js';

export class MergeEngine {
  /**
   * Reconcilia o Grafo de Conhecimento Semântico anterior com a nova extração,
   * aplicando evolução de ciclo de vida (metas, erros, purga de UserNodes).
   */
  public reconcileGraph(previousSession: HandoffSession, newSession: HandoffSession): HandoffSession {
    const nodeMap = new Map<string, AnyGraphNode>();

    // 1. Processar nós da sessão anterior (preservar histórico e decisões)
    for (const node of previousSession.nodes) {
      // Regra de purga de diretiva do usuário: UserNodes do ciclo anterior são descartados (efêmeros)
      if (node.type === 'UserNode') {
        continue;
      }
      nodeMap.set(node.id, { ...node });
    }

    // 2. Mesclar nós da nova sessão
    for (const node of newSession.nodes) {
      if (nodeMap.has(node.id)) {
        const existing = nodeMap.get(node.id)!;
        const merged = this.mergeIndividualNode(existing, node);
        nodeMap.set(node.id, merged);
      } else {
        nodeMap.set(node.id, { ...node });
      }
    }

    const mergedNodes = Array.from(nodeMap.values());
    const validNodeIds = new Set(mergedNodes.map((n) => n.id));

    // 3. Mesclar e higienizar arestas (sanitização de arestas órfãs)
    const edgeMap = new Map<string, GraphEdge>();
    for (const edge of [...previousSession.edges, ...newSession.edges]) {
      if (validNodeIds.has(edge.source) && validNodeIds.has(edge.target)) {
        edgeMap.set(edge.id, edge);
      }
    }

    return {
      schema_version: '1.1.0',
      session_id: newSession.session_id,
      timestamp: newSession.timestamp,
      workspace_path: newSession.workspace_path,
      source_agent: newSession.source_agent,
      target_agent: newSession.target_agent,
      git: newSession.git ?? previousSession.git,
      nodes: mergedNodes,
      edges: Array.from(edgeMap.values()),
    };
  }

  private mergeIndividualNode(existing: AnyGraphNode, update: AnyGraphNode): AnyGraphNode {
    const now = new Date().toISOString();

    // Se for GoalNode, preservar avanço para completed
    if (existing.type === 'GoalNode' && update.type === 'GoalNode') {
      const existingGoal = existing as GoalNode;
      const updateGoal = update as GoalNode;
      const finalStatus =
        existingGoal.status === 'completed' || updateGoal.status === 'completed'
          ? 'completed'
          : updateGoal.status;

      return {
        ...existingGoal,
        ...updateGoal,
        status: finalStatus,
        updated_at: now,
      };
    }

    // Se for ErrorNode, preservar transição para resolved
    if (existing.type === 'ErrorNode' && update.type === 'ErrorNode') {
      const existingError = existing as ErrorNode;
      const updateError = update as ErrorNode;
      const finalStatus =
        existingError.status === 'resolved' || updateError.status === 'resolved'
          ? 'resolved'
          : updateError.status;

      return {
        ...existingError,
        ...updateError,
        status: finalStatus,
        updated_at: now,
      };
    }

    // Se for FileNode, combinar status de modificação
    if (existing.type === 'FileNode' && update.type === 'FileNode') {
      const existingFile = existing as FileNode;
      const updateFile = update as FileNode;
      return {
        ...existingFile,
        ...updateFile,
        status: updateFile.status === 'modified' ? 'modified' : existingFile.status,
        updated_at: now,
      };
    }

    return {
      ...existing,
      ...update,
      updated_at: now,
    } as AnyGraphNode;
  }
}
