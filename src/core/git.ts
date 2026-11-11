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
      const statusPorcelain = this.runGit(workspacePath, 'status --porcelain');

      const uncommittedFiles: string[] = [];
      const lines = statusPorcelain.split('\n').filter((l) => l.trim().length > 0);
      for (const line of lines) {
        const filePath = line.substring(3).trim();
        if (filePath) uncommittedFiles.push(filePath);
      }

      return {
        branch: branch || 'unknown',
        commit_sha: commitSha || 'unknown',
        is_dirty: uncommittedFiles.length > 0,
        uncommitted_files: uncommittedFiles
      };
    } catch {
      return {
        branch: 'non-git',
        commit_sha: 'none',
        is_dirty: false,
        uncommitted_files: []
      };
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
        isDirty: currentContext.is_dirty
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
      isDirty: currentContext.is_dirty
    };
  }

  /**
   * Insere o arquivo transitório (.handoff_context.md) no .git/info/exclude
   * para evitar poluição no git status e commits acidentais.
   */
  public async excludeArtifact(workspacePath: string, artifactName = '.handoff_context.md'): Promise<void> {
    try {
      const gitDir = path.join(workspacePath, '.git');
      if (!fs.existsSync(gitDir)) return;

      const excludePath = path.join(gitDir, 'info', 'exclude');
      const infoDir = path.dirname(excludePath);

      if (!fs.existsSync(infoDir)) {
        fs.mkdirSync(infoDir, { recursive: true });
      }

      let content = '';
      if (fs.existsSync(excludePath)) {
        content = fs.readFileSync(excludePath, 'utf8');
      }

      if (!content.includes(artifactName)) {
        fs.appendFileSync(excludePath, `\n# Context Handoff Bridge Transient Artifacts\n${artifactName}\n`);
      }
    } catch {
      // Ignora silenciosamente se não for repo Git ou sem permissão
    }
  }

  private runGit(workspacePath: string, cmd: string): string {
    return execSync(`git ${cmd}`, {
      cwd: workspacePath,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000
    }).trim();
  }
}
