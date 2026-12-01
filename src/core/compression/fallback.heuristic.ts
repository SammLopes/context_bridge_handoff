import type { HandoffSession } from '../../types/session.js';
import type { AnyGraphNode, FileNode, ConceptNode } from '../../types/nodes.js';
import type { GraphEdge } from '../../types/edges.js';
import { GitService } from '../git.js';
import { cleanTranscript, lastUserRequest, citedPaths, errorHits } from './transcript-rules.js';

function truncateEnd(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}

function fileNodeId(filePath: string): string {
  return `file-${filePath.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

function citedSuffix(count: number | undefined): string {
  return count ? `; citado ${count}x na conversa` : '';
}

function truncateFilePathLabel(filePath: string, maxLen: number = 80): string {
  if (filePath.length <= maxLen) return filePath;
  return `...${filePath.slice(-(maxLen - 3))}`;
}

export class GitHeuristicFallback {
  constructor(private readonly gitService: GitService = new GitService()) {}

  public async execute(
    workspacePath: string,
    sourceAgent: string,
    targetAgent: string,
    rawTranscript?: string
  ): Promise<HandoffSession> {
    const gitContext = await this.gitService.getContext(workspacePath);
    const recentCommits = await this.gitService.getRecentCommits(workspacePath, 5);
    const now = new Date().toISOString();

    const nodes: AnyGraphNode[] = [];
    const edges: GraphEdge[] = [];
    const transcript = rawTranscript?.trim() ? rawTranscript : undefined;
    const cited = transcript ? citedPaths(transcript, workspacePath) : new Map<string, number>();

    // Gerar FileNodes para cada arquivo modificado/não commitado (respeitando label <= 80 e summary <= 200)
    for (const filePath of gitContext.uncommitted_files) {
      const fileNode: FileNode = {
        id: fileNodeId(filePath),
        type: 'FileNode',
        label: truncateFilePathLabel(filePath, 80),
        content_summary: truncateEnd(
          `Arquivo modificado durante a sessão do agente ${sourceAgent}: ${filePath}${citedSuffix(cited.get(filePath))}`,
          200
        ),
        status: 'modified',
        file_path: filePath,
        created_at: now,
        updated_at: now,
      };
      nodes.push(fileNode);
    }

    if (transcript) {
      this.addTranscriptNodes(transcript, workspacePath, gitContext.uncommitted_files, cited, now, nodes, edges);
    }

    // Incluir resumo dos últimos commits quando disponíveis
    if (recentCommits.length > 0) {
      const commitsSummary = truncateEnd(`Últimos commits: ${recentCommits.join(' | ')}`, 200);
      const commitsConcept: ConceptNode = {
        id: 'concept-recent-commits',
        type: 'ConceptNode',
        label: 'Histórico Recente de Commits',
        content_summary: commitsSummary,
        status: 'active',
        category: 'architecture',
        created_at: now,
        updated_at: now,
      };
      nodes.push(commitsConcept);
    }

    // Conceito base de fallback offline
    const fallbackConcept: ConceptNode = {
      id: 'concept-fallback-offline',
      type: 'ConceptNode',
      label: 'Fallback Heurístico Local',
      content_summary: truncateEnd(
        `Sessão sintetizada via GitHeuristicFallback a partir do estado local na branch '${gitContext.branch}'`,
        200
      ),
      status: 'active',
      category: 'architecture',
      created_at: now,
      updated_at: now,
    };
    nodes.push(fallbackConcept);

    return {
      schema_version: '1.1.0',
      session_id: `fallback-${Date.now()}`,
      timestamp: now,
      workspace_path: workspacePath,
      source_agent: sourceAgent,
      target_agent: targetAgent,
      git: gitContext,
      nodes,
      edges,
      transcript_tail: transcript ? cleanTranscript(transcript) : undefined,
    };
  }

  /**
   * Grafo mínimo por regras a partir do transcript: a última solicitação vira meta, os arquivos
   * citados que existem viram FileNode `read`, e as linhas de erro viram ErrorNode.
   * Arestas só onde a regra é objetiva: meta → arquivo modificado, erro → arquivo citado no erro.
   */
  private addTranscriptNodes(
    transcript: string,
    workspacePath: string,
    modifiedFiles: string[],
    cited: Map<string, number>,
    now: string,
    nodes: AnyGraphNode[],
    edges: GraphEdge[]
  ): void {
    const request = lastUserRequest(transcript);
    if (request) {
      nodes.push({
        id: 'goal-last-user-request',
        type: 'GoalNode',
        label: 'Última solicitação do usuário',
        content_summary: truncateEnd(request.replace(/\s+/g, ' '), 200),
        status: 'in_progress',
        priority: 'high',
        origin: 'transcript_rules',
        created_at: now,
        updated_at: now,
      });
      for (const filePath of modifiedFiles) {
        const target = fileNodeId(filePath);
        edges.push({
          id: `edge-goal-last-user-request-REQUIRES_MODIFICATION-${target}`,
          source: 'goal-last-user-request',
          target,
          relation: 'REQUIRES_MODIFICATION',
        });
      }
    }

    const modified = new Set(modifiedFiles);
    for (const [filePath, count] of cited) {
      if (modified.has(filePath)) continue;
      nodes.push({
        id: fileNodeId(filePath),
        type: 'FileNode',
        label: truncateFilePathLabel(filePath, 80),
        content_summary: `Citado ${count}x na conversa`,
        status: 'read',
        file_path: filePath,
        origin: 'transcript_rules',
        created_at: now,
        updated_at: now,
      });
    }

    for (const hit of errorHits(transcript, workspacePath)) {
      nodes.push({
        id: hit.id,
        type: 'ErrorNode',
        label: hit.label,
        content_summary: truncateEnd(hit.line, 200),
        status: 'active',
        error_message: hit.line,
        stack_trace_snippet: hit.location,
        origin: 'transcript_rules',
        created_at: now,
        updated_at: now,
      });
      if (hit.file) {
        const target = fileNodeId(hit.file);
        edges.push({ id: `edge-${hit.id}-AFFECTED-${target}`, source: hit.id, target, relation: 'AFFECTED' });
      }
    }
  }
}
