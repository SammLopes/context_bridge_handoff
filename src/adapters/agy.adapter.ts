import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { BaseAdapter, MAX_TRANSCRIPT_CHARS } from './base.adapter.js';
import type { AgentSessionInfo, AgentSpawnConfig } from './adapter.interface.js';

interface AgySessionCandidate {
  id: string;
  dir: string;
  logPath: string;
  mtime: number;
}

export class AgyAdapter extends BaseAdapter {
  public readonly agentName = 'agy';
  public readonly displayName = 'Antigravity CLI (Agy)';
  private readonly brainDir: string;

  constructor(customBrainDir?: string) {
    super();
    this.brainDir = customBrainDir || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain');
  }

  public async detect(workspacePath: string): Promise<boolean> {
    // 1. Verifica se há pasta local .gemini no workspace
    if (fs.existsSync(path.join(workspacePath, '.gemini'))) {
      return true;
    }

    // 2. Verifica se alguma sessão recente do brain referencia explicitamente este workspace
    const resolvedWorkspace = path.resolve(workspacePath);
    const matching = this.findMatchingSession(resolvedWorkspace);
    return matching !== null;
  }

  public async extract(workspacePath: string): Promise<AgentSessionInfo> {
    let transcript = '';
    const resolvedWorkspace = path.resolve(workspacePath);

    const candidate = this.findMatchingSession(resolvedWorkspace) ?? this.listRecentSessions(1)[0] ?? null;
    if (candidate) {
      try {
        transcript = this.extractWindowedTranscript(candidate.logPath);
      } catch {
        // Segue para fallback descritivo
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
    _workspacePath: string,
    contextFilePath: string,
    inlinePrompt?: string
  ): AgentSpawnConfig {
    // Modo interativo: prompt inicial curto (<= 150 chars) via flag -i (--prompt-interactive)
    const prompt = this.buildShortSpawnPrompt(contextFilePath, inlinePrompt);
    return {
      command: 'agy',
      args: ['-i', prompt],
      env: {
        HANDOFF_CONTEXT_FILE: contextFilePath,
      },
    };
  }

  private listRecentSessions(limit: number = 20): AgySessionCandidate[] {
    if (!fs.existsSync(this.brainDir)) return [];

    try {
      return fs
        .readdirSync(this.brainDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => {
          const dir = path.join(this.brainDir, d.name);
          const logPath = path.join(dir, '.system_generated', 'logs', 'transcript.jsonl');
          const mtime = fs.existsSync(logPath)
            ? fs.statSync(logPath).mtimeMs
            : fs.statSync(dir).mtimeMs;
          return { id: d.name, dir, logPath, mtime };
        })
        .filter((s) => fs.existsSync(s.logPath))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, limit);
    } catch {
      return [];
    }
  }

  private findMatchingSession(resolvedWorkspace: string): AgySessionCandidate | null {
    const sessions = this.listRecentSessions(20);
    for (const session of sessions) {
      try {
        const head = this.readFileHead(session.logPath, 64 * 1024);
        if (head.includes(resolvedWorkspace)) {
          return session;
        }
        const tail = this.readFileTail(session.logPath, 64 * 1024);
        if (tail.includes(resolvedWorkspace)) {
          return session;
        }
      } catch {
        // Ignora sessão ilegível
      }
    }
    return null;
  }

  private extractWindowedTranscript(logPath: string): string {
    const rawTail = this.readFileTail(logPath, 256 * 1024);
    const lines = rawTail.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const extractedEntries: string[] = [];

    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        const entryType = typeof parsed.type === 'string' ? parsed.type : undefined;
        const content = typeof parsed.content === 'string' ? parsed.content.trim() : '';

        if (!content) continue;

        if (entryType === 'USER_INPUT') {
          extractedEntries.push(`[USER]: ${content}`);
        } else if (entryType === 'PLANNER_RESPONSE') {
          extractedEntries.push(`[ASSISTANT]: ${content}`);
        } else if (!entryType) {
          // Suporta JSONL simplificado (ex: fixtures de teste)
          extractedEntries.push(content);
        }
      } catch {
        // Ignora linhas JSONL malformadas
      }
    }

    if (extractedEntries.length === 0) {
      return rawTail.slice(-MAX_TRANSCRIPT_CHARS);
    }

    // Mantém a janela mais recente dentro de MAX_TRANSCRIPT_CHARS
    const windowed: string[] = [];
    let totalChars = 0;
    for (let i = extractedEntries.length - 1; i >= 0; i--) {
      const entry = extractedEntries[i];
      if (totalChars + entry.length > MAX_TRANSCRIPT_CHARS) {
        if (windowed.length === 0) {
          windowed.unshift(entry.slice(-MAX_TRANSCRIPT_CHARS));
        }
        break;
      }
      windowed.unshift(entry);
      totalChars += entry.length + 1;
    }

    return windowed.join('\n');
  }
}
