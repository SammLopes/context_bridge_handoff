import type { HandoffSession } from '../../types/session.js';
import type { AnyGraphNode, GoalNode, ErrorNode, FileNode } from '../../types/nodes.js';
import type { GraphEdge } from '../../types/edges.js';

export class MergeEngine {
  /**
   * Reconcilia o Grafo de Conhecimento Semântico anterior com a nova extração,
   * aplicando evolução de ciclo de vida (metas, erros, purga de UserNodes),
   * deduplicação semântica de FileNodes por `file_path` e remapeamento/higienização de arestas.
   */
  public reconcileGraph(previousSession: HandoffSession, newSession: HandoffSession): HandoffSession {
    const nodeMap = new Map<string, AnyGraphNode>();
    const filePathToCanonicalId = new Map<string, string>();
    const idAliasMap = new Map<string, string>();

    // 1. Processar nós da sessão anterior (preservar histórico e decisões)
    for (const node of previousSession.nodes) {
      // Regra de purga de diretiva do usuário: UserNodes do ciclo anterior são descartados (efêmeros)
      if (node.type === 'UserNode') {
        continue;
      }
      // Nós tirados da conversa pelo fallback valem só para o ciclo deles; a sessão nova gera os seus.
      if (node.origin) {
        continue;
      }
      nodeMap.set(node.id, { ...node });
      if (node.type === 'FileNode') {
        filePathToCanonicalId.set(node.file_path, node.id);
      }
    }

    // 2. Mesclar nós da nova sessão (por ID ou chave semântica canônica `file_path`)
    for (const node of newSession.nodes) {
      if (nodeMap.has(node.id)) {
        const existing = nodeMap.get(node.id)!;
        const merged = this.mergeIndividualNode(existing, node);
        nodeMap.set(node.id, merged);
        if (merged.type === 'FileNode') {
          filePathToCanonicalId.set(merged.file_path, merged.id);
        }
      } else if (node.type === 'FileNode' && filePathToCanonicalId.has(node.file_path)) {
        const canonicalId = filePathToCanonicalId.get(node.file_path)!;
        const existing = nodeMap.get(canonicalId)!;
        idAliasMap.set(node.id, canonicalId);
        const merged = this.mergeIndividualNode(existing, { ...node, id: canonicalId });
        nodeMap.set(canonicalId, merged);
      } else {
        nodeMap.set(node.id, { ...node });
        if (node.type === 'FileNode') {
          filePathToCanonicalId.set(node.file_path, node.id);
        }
      }
    }

    const mergedNodes = Array.from(nodeMap.values());
    const validNodeIds = new Set(mergedNodes.map((n) => n.id));

    // 3. Mesclar, remapear IDs consolidados e higienizar arestas órfãs
    const edgeMap = new Map<string, GraphEdge>();
    const semanticEdgeKeys = new Set<string>();

    for (const edge of [...previousSession.edges, ...newSession.edges]) {
      const remappedSource = idAliasMap.get(edge.source) ?? edge.source;
      const remappedTarget = idAliasMap.get(edge.target) ?? edge.target;

      if (!validNodeIds.has(remappedSource) || !validNodeIds.has(remappedTarget)) {
        continue;
      }

      const semanticKey = `${remappedSource}|${edge.relation}|${remappedTarget}`;
      if (semanticEdgeKeys.has(semanticKey)) {
        continue;
      }

      semanticEdgeKeys.add(semanticKey);
      edgeMap.set(edge.id, {
        ...edge,
        source: remappedSource,
        target: remappedTarget,
      });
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
      // O trecho literal é do ciclo atual: substitui o anterior, não acumula.
      transcript_tail: newSession.transcript_tail,
    };
  }

  /** A sessão sem os nós do fallback tirados da conversa, e sem as arestas que apontavam para eles. */
  public withoutTranscriptRuleNodes(session: HandoffSession): HandoffSession {
    const nodes = session.nodes.filter((n) => !n.origin);
    const kept = new Set(nodes.map((n) => n.id));
    const edges = session.edges.filter((e) => kept.has(e.source) && kept.has(e.target));
    return { ...session, nodes, edges };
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
        id: existingGoal.id,
        origin: existingGoal.origin,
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
        id: existingError.id,
        origin: existingError.origin,
        status: finalStatus,
        updated_at: now,
      };
    }

    // Se for FileNode, combinar status de modificação mantendo o ID canônico
    if (existing.type === 'FileNode' && update.type === 'FileNode') {
      const existingFile = existing as FileNode;
      const updateFile = update as FileNode;
      return {
        ...existingFile,
        ...updateFile,
        id: existingFile.id,
        origin: existingFile.origin,
        status: updateFile.status === 'modified' ? 'modified' : existingFile.status,
        updated_at: now,
      };
    }

    return {
      ...existing,
      ...update,
      id: existing.id,
      origin: existing.origin,
      updated_at: now,
    } as AnyGraphNode;
  }
}
