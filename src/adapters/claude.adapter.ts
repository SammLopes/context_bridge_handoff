import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { BaseAdapter } from './base.adapter.js';
import type { AgentSessionInfo, AgentSpawnConfig } from './adapter.interface.js';

export class ClaudeAdapter extends BaseAdapter {
  public readonly agentName = 'claude';
  public readonly displayName = 'Claude Code (CLI)';
  private readonly baseClaudeDir: string;

  constructor(customClaudeDir?: string) {
    super();
    this.baseClaudeDir = customClaudeDir || path.join(os.homedir(), '.claude');
  }

  public async detect(workspacePath: string): Promise<boolean> {
    // 1. Verifica se há diretório local .claude no workspace
    if (fs.existsSync(path.join(workspacePath, '.claude'))) {
      return true;
    }

    // 2. Verifica se há projetos cadastrados sob ~/.claude/projects
    const projectsDir = path.join(this.baseClaudeDir, 'projects');
    if (fs.existsSync(projectsDir)) {
      const sanitized = workspacePath.replace(/[^a-zA-Z0-9_-]/g, '-');
      const candidates = fs.readdirSync(projectsDir);
      if (candidates.some((c) => c.includes(sanitized))) {
        return true;
      }
    }

    return false;
  }

  public async extract(workspacePath: string): Promise<AgentSessionInfo> {
    let transcript = '';
    const projectsDir = path.join(this.baseClaudeDir, 'projects');

    if (fs.existsSync(projectsDir)) {
      const sanitized = workspacePath.replace(/[^a-zA-Z0-9_-]/g, '-');
      const matching = fs.readdirSync(projectsDir).filter((c) => c.includes(sanitized));

      if (matching.length > 0) {
        const latestProjectDir = path.join(projectsDir, matching[0]);
        const recentFiles = this.readRecentFiles(latestProjectDir, 2);
        if (recentFiles.length > 0) {
          try {
            transcript = fs.readFileSync(recentFiles[0], 'utf8');
          } catch {
            // Segue para fallback
          }
        }
      }
    }

    if (!transcript) {
      transcript = `Claude Code session extracted at ${new Date().toISOString()} for workspace ${workspacePath}`;
    }

    return {
      sourceAgent: this.agentName,
      rawTranscript: transcript,
      lastModified: Date.now(),
    };
  }

  public getSpawnConfig(
    workspacePath: string,
    contextFilePath: string,
    inlinePrompt?: string
  ): AgentSpawnConfig {
    const args: string[] = [];

    // Se houver prompt de instrução curto (<= 150 caracteres)
    if (inlinePrompt && inlinePrompt.length <= 150) {
      args.push('--prompt', `${inlinePrompt} (Contexto em ${contextFilePath})`);
    } else {
      args.push('--prompt', `Retome o trabalho utilizando o contexto semântico em ${contextFilePath}`);
    }

    return {
      command: 'claude',
      args,
    };
  }
}
