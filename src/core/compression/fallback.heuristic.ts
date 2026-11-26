import type { HandoffSession } from '../../types/session.js';
import type { FileNode, ConceptNode } from '../../types/nodes.js';
import { GitService } from '../git.js';

function truncateEnd(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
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
    targetAgent: string
  ): Promise<HandoffSession> {
    const gitContext = await this.gitService.getContext(workspacePath);
    const recentCommits = await this.gitService.getRecentCommits(workspacePath, 5);
    const now = new Date().toISOString();

    const nodes: (FileNode | ConceptNode)[] = [];

    // Gerar FileNodes para cada arquivo modificado/não commitado (respeitando label <= 80 e summary <= 200)
    for (const filePath of gitContext.uncommitted_files) {
      const fileNode: FileNode = {
        id: `file-${filePath.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
        type: 'FileNode',
        label: truncateFilePathLabel(filePath, 80),
        content_summary: truncateEnd(
          `Arquivo modificado durante a sessão do agente ${sourceAgent}: ${filePath}`,
          200
        ),
        status: 'modified',
        file_path: filePath,
        created_at: now,
        updated_at: now,
      };
      nodes.push(fileNode);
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
      edges: [],
    };
  }
}
