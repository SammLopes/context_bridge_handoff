import { DatabaseSync } from 'node:sqlite';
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
    const dbPath = path.join(this.baseDir, 'opencode.db');
    const target = path.resolve(workspacePath);

    let db: DatabaseSync | null = null;
    try {
      if (!fs.existsSync(dbPath)) {
        return false;
      }

      db = new DatabaseSync(dbPath);

      // Use hardcoded resolved path in SQL since ? placeholders
      // are not supported by this SQLite experimental version
      const sql = `SELECT id FROM session WHERE directory IN ('${target}', '${target}') ORDER BY time_updated DESC LIMIT 1`;
      const stmt = db!.prepare(sql);
      const rows = stmt.all() as Array<{ id: string }>;

      return rows.length > 0;
    } catch {
      return false;
    } finally {
      db?.close();
    }
  }

  public async extract(workspacePath: string): Promise<AgentSessionInfo> {
    const dbPath = path.join(this.baseDir, 'opencode.db');
    const target = path.resolve(workspacePath);
    let db: DatabaseSync | null = null;
    let transcript = '';
    let lastModified = Date.now();

    try {
      if (!fs.existsSync(dbPath)) {
        transcript = `OpenCode CLI transcript extracted at ${new Date().toISOString()} for workspace ${workspacePath}`;
      } else {
db = new DatabaseSync(dbPath);

        // Use hardcoded resolved path in SQL
        const sql = `SELECT id, time_updated FROM session WHERE directory IN ('${target}', '${target}') ORDER BY time_updated DESC LIMIT 1`;
        const stmt = db!.prepare(sql);
        const rows = stmt.all() as Array<{ id: string; time_updated: number }>;

        if (rows.length === 0) {
          transcript = `OpenCode CLI transcript extracted at ${new Date().toISOString()} for workspace ${workspacePath}`;
        } else {
          const session = rows[0];
          lastModified = session.time_updated;
          const sessionId = session.id;

          // Query messages
          const msgSql = `SELECT role, data, time_created FROM message WHERE session_id = '${sessionId}' ORDER BY time_created ASC`;
          const msgStmt = db!.prepare(msgSql);
          const messages = msgStmt.all() as Array<{ role: string; data: string; time_created: number }>;

          // Query parts
          const partSql = `SELECT type, data, time_created FROM part WHERE session_id = '${sessionId}' ORDER BY time_created ASC`;
          const partStmt = db!.prepare(partSql);
          const parts = partStmt.all() as Array<{ type: string; data: string; time_created: number }>;

          const userMessages: string[] = [];
          const assistantMessages: string[] = [];
          const toolLines: string[] = [];

          for (const msg of messages) {
            if (msg.role === 'user' && msg.data && msg.data.trim()) {
              userMessages.push(msg.data.trim());
            } else if (msg.role === 'assistant' && msg.data && msg.data.trim()) {
              assistantMessages.push(msg.data.trim());
            }
          }

          for (const part of parts) {
            if (part.type === 'text' && part.data && part.data.trim()) {
              toolLines.push(`[USER]: ${part.data.trim()}`);
            } else if (part.type === 'tool' && part.data) {
              toolLines.push(`[TOOL]: ${part.data}`);
            }
          }

          const allContent: string[] = [];
          for (const u of userMessages) {
            allContent.push(`[USER]: ${u}`);
          }
          for (const a of assistantMessages) {
            allContent.push(`[ASSISTANT]: ${a}`);
          }
          for (const t of toolLines) {
            allContent.push(t);
          }

          if (allContent.length === 0) {
            transcript = `OpenCode CLI transcript extracted at ${new Date().toISOString()} for workspace ${workspacePath}`;
          } else {
            const windowed: string[] = [];
            let totalChars = 0;
            for (let i = allContent.length - 1; i >= 0; i--) {
              const entry = allContent[i];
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
      transcript = `OpenCode CLI transcript extracted at ${new Date().toISOString()} for workspace ${workspacePath}`;
    } finally {
      db?.close();
    }

    return {
      sourceAgent: this.agentName,
      rawTranscript: transcript,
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
}