import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { BaseAdapter, MAX_TRANSCRIPT_CHARS } from './base.adapter.js';
import type { AgentSessionInfo, AgentSpawnConfig } from './adapter.interface.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
type SqliteDatabase = InstanceType<typeof DatabaseSync>;

export class OpenCodeAdapter extends BaseAdapter {
  public readonly agentName = 'opencode';
  public readonly displayName = 'OpenCode CLI';
  private readonly baseDir: string;

  constructor(customBaseDir?: string) {
    super();
    this.baseDir = customBaseDir || path.join(os.homedir(), '.local', 'share', 'opencode');
  }

  public async detect(workspacePath: string): Promise<boolean> {
    const dbPath = path.join(this.baseDir, 'opencode.db');
    if (!fs.existsSync(dbPath)) {
      return false;
    }

    const [resolved, real] = this.resolveWorkspacePaths(workspacePath);
    let db: SqliteDatabase | null = null;

    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const stmt = db.prepare(
        'SELECT id FROM session WHERE directory IN (?, ?) ORDER BY time_updated DESC LIMIT 1'
      );
      const row = stmt.get(resolved, real) as { id?: string } | undefined;
      return Boolean(row?.id);
    } catch {
      return false;
    } finally {
      db?.close();
    }
  }

  public async extract(workspacePath: string): Promise<AgentSessionInfo> {
    const dbPath = path.join(this.baseDir, 'opencode.db');
    const [resolved, real] = this.resolveWorkspacePaths(workspacePath);
    let db: SqliteDatabase | null = null;
    let transcript = '';
    let lastModified = Date.now();

    try {
      if (fs.existsSync(dbPath)) {
        db = new DatabaseSync(dbPath, { readOnly: true });

        const sessionStmt = db.prepare(
          'SELECT id, time_updated FROM session WHERE directory IN (?, ?) ORDER BY time_updated DESC LIMIT 1'
        );
        const session = sessionStmt.get(resolved, real) as
          | { id?: string; time_updated?: number }
          | undefined;

        if (session?.id) {
          lastModified = Number(session.time_updated) || Date.now();
          const sessionId = session.id;

          const msgStmt = db.prepare(
            'SELECT id, data FROM message WHERE session_id = ? ORDER BY time_created ASC'
          );
          const messages = msgStmt.all(sessionId) as Array<{ id: string; data: string }>;

          const roleByMessageId = new Map<string, 'USER' | 'ASSISTANT'>();
          for (const msg of messages) {
            try {
              const parsed = JSON.parse(msg.data) as { role?: string };
              if (parsed.role === 'user') {
                roleByMessageId.set(msg.id, 'USER');
              } else if (parsed.role === 'assistant') {
                roleByMessageId.set(msg.id, 'ASSISTANT');
              }
            } catch {
              // Ignora message.data malformado
            }
          }

          const partStmt = db.prepare(
            'SELECT message_id, data FROM part WHERE session_id = ? ORDER BY time_created ASC'
          );
          const parts = partStmt.all(sessionId) as Array<{ message_id: string; data: string }>;

          const entries: string[] = [];
          for (const part of parts) {
            try {
              const parsed = JSON.parse(part.data) as {
                type?: string;
                text?: string;
                tool?: string;
              };
              if (parsed.type === 'text' && parsed.text?.trim()) {
                const role = roleByMessageId.get(part.message_id) ?? 'USER';
                entries.push(`[${role}]: ${parsed.text.trim()}`);
              } else if (parsed.type === 'tool' && parsed.tool) {
                entries.push(`[TOOL]: ${parsed.tool}`);
              }
            } catch {
              // Ignora part.data malformado
            }
          }

          if (entries.length > 0) {
            const windowed: string[] = [];
            let totalChars = 0;
            for (let i = entries.length - 1; i >= 0; i--) {
              const entry = entries[i];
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
      }
    } catch {
      // Segue para fallback descritivo
    } finally {
      db?.close();
    }

    if (!transcript) {
      transcript = `OpenCode CLI transcript extracted at ${new Date().toISOString()} for workspace ${workspacePath}`;
    }

    return {
      sourceAgent: this.agentName,
      rawTranscript: transcript.slice(-MAX_TRANSCRIPT_CHARS),
      lastModified,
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
      args: ['--prompt', prompt],
      env: { HANDOFF_CONTEXT_FILE: contextFilePath },
    };
  }

  private resolveWorkspacePaths(workspacePath: string): [string, string] {
    const resolved = path.resolve(workspacePath);
    let real = resolved;
    if (fs.existsSync(resolved)) {
      try {
        real = fs.realpathSync(resolved);
      } catch {
        real = resolved;
      }
    }
    return [resolved, real];
  }
}
