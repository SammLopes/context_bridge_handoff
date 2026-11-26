import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { BaseAdapter, MAX_TRANSCRIPT_CHARS, MAX_INLINE_PROMPT_LENGTH } from './base.adapter.js';
import type { AgentSessionInfo, AgentSpawnConfig } from './adapter.interface.js';

export class OpenCodeAdapter extends BaseAdapter {
  public readonly agentName = 'opencode';
  public readonly displayName = 'OpenCode CLI';
  private readonly baseDir: string;

  constructor(customBaseDir?: string) {
    super();
    this.baseDir = customBaseDir || path.join(os.homedir(), '.local', 'share', 'opencode');
  }

  public async detect(workspacePath: string): Promise<boolean> {
    const resolvedWorkspace = path.resolve(workspacePath);
    const storagePath = path.join(resolvedWorkspace, '.local', 'share', 'opencode', 'storage');
    return fs.existsSync(storagePath);
  }

  public async extract(workspacePath: string): Promise<AgentSessionInfo> {
    const logPath = path.join(this.baseDir, 'log', 'opencode.log');
    let transcript = '';

    if (fs.existsSync(logPath)) {
      const rawTail = this.readFileTail(logPath, MAX_TRANSCRIPT_CHARS);
      const lines = rawTail.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const extractedEntries: string[] = [];

      for (const line of lines) {
        try {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          const type = typeof parsed.type === 'string' ? parsed.type : '';
          const content = typeof parsed.content === 'string' ? parsed.content.trim() : '';

          if (!content) continue;

          if (type === 'USER_INPUT') {
            extractedEntries.push(`[USER]: ${content}`);
          } else if (type === 'ASSISTANT_RESPONSE') {
            extractedEntries.push(`[ASSISTANT]: ${content}`);
          } else if (type === 'TOOL_CALL') {
            extractedEntries.push(`[TOOL]: ${content}`);
          } else if (type === 'TERMINATION') {
            extractedEntries.push(`[TERM]: ${content}`);
          } else {
            extractedEntries.push(content);
          }
        } catch {
          // Ignora linhas não-JSON
        }
      }

      if (extractedEntries.length === 0) {
        transcript = rawTail.slice(-MAX_TRANSCRIPT_CHARS);
      } else {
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
        transcript = windowed.join('\n');
      }
    }

    if (!transcript) {
      transcript = `OpenCode CLI transcript extracted at ${new Date().toISOString()} for workspace ${workspacePath}`;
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
    const prompt = this.buildShortSpawnPrompt(contextFilePath, inlinePrompt);
    return {
      command: 'opencode',
      args: [prompt],
      env: { HANDOFF_CONTEXT_FILE: contextFilePath },
    };
  }
}