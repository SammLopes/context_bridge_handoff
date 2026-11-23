import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { BaseAdapter } from './base.adapter.js';
import type { AgentSessionInfo, AgentSpawnConfig } from './adapter.interface.js';

export class AgyAdapter extends BaseAdapter {
  public readonly agentName = 'agy';
  public readonly displayName = 'Antigravity CLI (Agy)';
  private readonly brainDir: string;

  constructor(customBrainDir?: string) {
    super();
    this.brainDir = customBrainDir || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain');
  }

  public async detect(workspacePath: string): Promise<boolean> {
    // 1. Verifica se há arquivo local .gemini no workspace
    if (fs.existsSync(path.join(workspacePath, '.gemini'))) {
      return true;
    }

    // 2. Verifica se o brain global possui sessões recentes
    if (fs.existsSync(this.brainDir)) {
      return true;
    }

    return false;
  }

  public async extract(workspacePath: string): Promise<AgentSessionInfo> {
    let transcript = '';

    if (fs.existsSync(this.brainDir)) {
      const sessions = fs
        .readdirSync(this.brainDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => ({
          id: d.name,
          dir: path.join(this.brainDir, d.name),
          mtime: fs.statSync(path.join(this.brainDir, d.name)).mtimeMs,
        }))
        .sort((a, b) => b.mtime - a.mtime);

      if (sessions.length > 0) {
        const latestSession = sessions[0];
        const logPath = path.join(latestSession.dir, '.system_generated', 'logs', 'transcript.jsonl');
        if (fs.existsSync(logPath)) {
          try {
            transcript = fs.readFileSync(logPath, 'utf8');
          } catch {
            // Fallback
          }
        }
      }
    }

    if (!transcript) {
      transcript = `Antigravity CLI transcript extracted at ${new Date().toISOString()} for workspace ${workspacePath}`;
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

    if (inlinePrompt && inlinePrompt.length <= 150) {
      args.push(inlinePrompt);
    } else {
      args.push(`Retome as atividades consumindo o arquivo de contexto ${contextFilePath}`);
    }

    return {
      command: 'agy',
      args,
    };
  }
}
