import type { HandoffSession } from '../../types/session.js';
import type { FileNode, ConceptNode } from '../../types/nodes.js';
import { GitService } from '../git.js';

export class GitHeuristicFallback {
  constructor(private readonly gitService: GitService = new GitService()) {}

  public async execute(
    workspacePath: string,
    sourceAgent: string,
    targetAgent: string
  ): Promise<HandoffSession> {
    const gitContext = await this.gitService.getContext(workspacePath);
    const now = new Date().toISOString();

    const nodes: (FileNode | ConceptNode)[] = [];

    // Gerar FileNodes para cada arquivo modificado/não commitado
    for (const filePath of gitContext.uncommitted_files) {
      const fileNode: FileNode = {
        id: `file-${filePath.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
        type: 'FileNode',
        label: filePath,
        content_summary: `Arquivo modificado durante a sessão do agente ${sourceAgent}`,
        status: 'modified',
        file_path: filePath,
        created_at: now,
        updated_at: now,
      };
      nodes.push(fileNode);
    }

    // Conceito base de fallback offline
    const fallbackConcept: ConceptNode = {
      id: 'concept-fallback-offline',
      type: 'ConceptNode',
      label: 'Fallback Heurístico Local',
      content_summary: `Sessão sintetizada via GitHeuristicFallback a partir do estado local na branch '${gitContext.branch}'`,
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
