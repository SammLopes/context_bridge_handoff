import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import type { GitContext, HandoffSession } from '../types/session.js';

export interface BranchValidationResult {
  isConsistent: boolean;
  hasBranchChanged: boolean;
  hasCommitChanged: boolean;
  currentBranch: string;
  previousBranch?: string;
  currentCommit: string;
  previousCommit?: string;
  warningMessage?: string;
  isDirty: boolean;
}

export class GitService {
  /**
   * Extrai o contexto Git completo e determinístico do workspace.
   */
  public async getContext(workspacePath: string): Promise<GitContext> {
    try {
      const branch = this.runGit(workspacePath, 'rev-parse --abbrev-ref HEAD');
      const commitSha = this.runGit(workspacePath, 'rev-parse --short HEAD');
      // Usa runGitRaw para preservar o espaço inicial da coluna X do formato `XY PATH`
      const statusPorcelain = this.runGitRaw(workspacePath, 'status --porcelain');

      const uncommittedFiles: string[] = [];
      const lines = statusPorcelain.split(/\r?\n/).filter((l) => l.length >= 4);
      for (const line of lines) {
        let filePath = line.slice(3).trim();
        if (!filePath) continue;

        // Trata arquivos renomeados no formato `old/path -> new/path`
        if (filePath.includes(' -> ')) {
          const parts = filePath.split(' -> ');
          filePath = parts[parts.length - 1].trim();
        }

        // Remove aspas adicionadas pelo Git em caminhos com espaços
        if (filePath.startsWith('"') && filePath.endsWith('"')) {
          filePath = filePath.slice(1, -1);
        }

        if (filePath) uncommittedFiles.push(filePath);
      }

      return {
        branch: branch || 'unknown',
        commit_sha: commitSha || 'unknown',
        is_dirty: uncommittedFiles.length > 0,
        uncommitted_files: uncommittedFiles,
      };
    } catch {
      return {
        branch: 'non-git',
        commit_sha: 'none',
        is_dirty: false,
        uncommitted_files: [],
      };
    }
  }

  /**
   * Retorna os últimos commits do repositório em formato compacto (`--oneline`).
   */
  public async getRecentCommits(workspacePath: string, limit: number = 5): Promise<string[]> {
    try {
      const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)));
      const output = this.runGit(workspacePath, `log -n ${safeLimit} --oneline`);
      if (!output) return [];
      return output
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
    } catch {
      return [];
    }
  }

  /**
   * Valida se houve deriva de branch ou commit entre o snapshot anterior e a execução atual (Lacuna 3).
   */
  public async validateBranchConsistency(
    workspacePath: string,
    previousSession?: HandoffSession
  ): Promise<BranchValidationResult> {
    const currentContext = await this.getContext(workspacePath);

    if (!previousSession || !previousSession.git) {
      return {
        isConsistent: true,
        hasBranchChanged: false,
        hasCommitChanged: false,
        currentBranch: currentContext.branch,
        currentCommit: currentContext.commit_sha,
        isDirty: currentContext.is_dirty,
      };
    }

    const prevGit = previousSession.git;
    const hasBranchChanged = prevGit.branch !== 'unknown' && prevGit.branch !== currentContext.branch;
    const hasCommitChanged = prevGit.commit_sha !== 'none' && prevGit.commit_sha !== currentContext.commit_sha;

    let warningMessage: string | undefined;
    if (hasBranchChanged) {
      warningMessage = `Atenção: O snapshot anterior foi gerado na branch '${prevGit.branch}', mas o workspace atual está na branch '${currentContext.branch}'.`;
    } else if (hasCommitChanged && currentContext.is_dirty) {
      warningMessage = `Aviso: A branch continua '${currentContext.branch}', mas novos commits ou alterações locais não commitadas ocorreram desde a última transição.`;
    }

    return {
      isConsistent: !hasBranchChanged,
      hasBranchChanged,
      hasCommitChanged,
      currentBranch: currentContext.branch,
      previousBranch: prevGit.branch,
      currentCommit: currentContext.commit_sha,
      previousCommit: prevGit.commit_sha,
      warningMessage,
      isDirty: currentContext.is_dirty,
    };
  }

  /**
   * Insere artefatos transitórios do GCH (ex: .handoff_context.md, .handoff/) no .git/info/exclude
   * sem duplicação, evitando poluição no git status e commits acidentais.
   */
  public async excludeArtifact(
    workspacePath: string,
    artifacts: string | string[] = ['.handoff_context.md', '.handoff/']
  ): Promise<void> {
    try {
      // O git resolve o caminho: em worktree o `.git` é arquivo e o exclude fica no diretório comum.
      // Fora de um repositório o comando falha e o catch abaixo ignora.
      const excludePath = path.resolve(workspacePath, this.runGit(workspacePath, 'rev-parse --git-path info/exclude'));
      const infoDir = path.dirname(excludePath);

      if (!fs.existsSync(infoDir)) {
        fs.mkdirSync(infoDir, { recursive: true });
      }

      let content = '';
      if (fs.existsSync(excludePath)) {
        content = fs.readFileSync(excludePath, 'utf8');
      }

      const existingLines = new Set(content.split(/\r?\n/).map((line) => line.trim()));
      const requestedList = Array.isArray(artifacts) ? artifacts : [artifacts];
      const missing = requestedList.map((a) => a.trim()).filter((a) => a.length > 0 && !existingLines.has(a));

      if (missing.length === 0) return;

      const header = '# Context Handoff Bridge Transient Artifacts';
      const prefix = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
      const headerBlock = existingLines.has(header) ? '' : `${prefix}${header}\n`;
      const body = `${missing.join('\n')}\n`;

      fs.appendFileSync(excludePath, `${headerBlock ? headerBlock : prefix}${body}`);
    } catch {
      // Ignora silenciosamente se não for repo Git ou sem permissão
    }
  }

  private runGit(workspacePath: string, cmd: string): string {
    return this.runGitRaw(workspacePath, cmd).trim();
  }

  private runGitRaw(workspacePath: string, cmd: string): string {
    return execSync(`git ${cmd}`, {
      cwd: workspacePath,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).replace(/[\r\n]+$/, '');
  }
}
