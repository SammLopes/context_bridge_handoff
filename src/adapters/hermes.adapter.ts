import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { BaseAdapter, MAX_TRANSCRIPT_CHARS } from './base.adapter.js';
import type { AgentSessionInfo, AgentSpawnConfig } from './adapter.interface.js';

interface HermesCandidateFile {
  fullPath: string;
  ext: '.json' | '.jsonl' | '.md';
  mtime: number;
  size: number;
  priority: number;
}

const SUPPORTED_EXTENSIONS = new Set(['.json', '.jsonl', '.md']);
const DETECTION_READ_BYTES = 64 * 1024;
const EXTRACTION_TAIL_BYTES = 256 * 1024;

export class HermesAdapter extends BaseAdapter {
  public readonly agentName = 'hermes';
  public readonly displayName = 'Hermes CLI';
  private readonly baseDir: string;

  constructor(baseDir?: string) {
    super();
    this.baseDir = baseDir || path.join(os.homedir(), '.hermes');
  }

  public async detect(workspacePath: string): Promise<boolean> {
    return this.findMatchingFile(workspacePath) !== null;
  }

  public async extract(workspacePath: string): Promise<AgentSessionInfo> {
    let transcript = '';
    const candidate = this.findMatchingFile(workspacePath) ?? this.listCandidateFiles(1)[0] ?? null;

    if (candidate) {
      try {
        transcript = this.extractWindowedTranscript(candidate);
      } catch {
        // Segue para fallback descritivo
      }
    }

    if (!transcript) {
      transcript = `Hermes CLI session extracted at ${new Date().toISOString()} for workspace ${workspacePath}`;
    }

    return {
      sourceAgent: this.agentName,
      rawTranscript: transcript.slice(-MAX_TRANSCRIPT_CHARS),
      lastModified: candidate?.mtime ?? Date.now(),
    };
  }

  public getSpawnConfig(
    _workspacePath: string,
    contextFilePath: string,
    inlinePrompt?: string
  ): AgentSpawnConfig {
    const prompt = this.buildShortSpawnPrompt(contextFilePath, inlinePrompt);
    return {
      command: 'hermes',
      args: [prompt],
      env: {
        HANDOFF_CONTEXT_FILE: contextFilePath,
      },
    };
  }

  private normalizeWorkspaceVariants(workspacePath: string): string[] {
    const variants = new Set<string>();
    const resolved = path.resolve(workspacePath);
    variants.add(resolved);

    if (fs.existsSync(resolved)) {
      try {
        variants.add(fs.realpathSync(resolved));
      } catch {
        // Ignora erro de realpath
      }
    }

    return Array.from(variants).filter((v) => v.length > 0);
  }

  private containsWorkspaceReference(text: string, variants: string[]): boolean {
    for (const variant of variants) {
      const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const boundaryRegex = new RegExp(`${escaped}(?![a-zA-Z0-9._-])`);
      if (boundaryRegex.test(text)) {
        return true;
      }
    }
    return false;
  }

  private listCandidateFiles(limit: number = 50): HermesCandidateFile[] {
    if (!fs.existsSync(this.baseDir)) return [];

    const candidates: HermesCandidateFile[] = [];
    const seen = new Set<string>();

    const addFile = (fullPath: string, priority: number): void => {
      if (seen.has(fullPath)) return;
      const ext = path.extname(fullPath).toLowerCase();
      if (!SUPPORTED_EXTENSIONS.has(ext)) return;

      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) return;
        seen.add(fullPath);
        candidates.push({
          fullPath,
          ext: ext as '.json' | '.jsonl' | '.md',
          mtime: stat.mtimeMs,
          size: stat.size,
          priority,
        });
      } catch {
        // Ignora arquivos inacessíveis
      }
    };

    const scanDirectory = (dir: string, priority: number, allowSubdirs: boolean): void => {
      if (!fs.existsSync(dir)) return;
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          if (entry.isFile()) {
            addFile(fullPath, priority);
          } else if (allowSubdirs && entry.isDirectory()) {
            scanDirectory(fullPath, priority, false);
          }
        }
      } catch {
        // Ignora diretórios ilegíveis
      }
    };

    // Varre apenas sessions/, logs/ e arquivos diretos da raiz (nunca skills/)
    scanDirectory(path.join(this.baseDir, 'sessions'), 3, true);
    scanDirectory(path.join(this.baseDir, 'logs'), 2, true);
    scanDirectory(this.baseDir, 1, false);

    return candidates
      .sort((a, b) => {
        if (b.mtime !== a.mtime) return b.mtime - a.mtime;
        if (b.priority !== a.priority) return b.priority - a.priority;
        return a.fullPath.localeCompare(b.fullPath);
      })
      .slice(0, limit);
  }

  private findMatchingFile(workspacePath: string): HermesCandidateFile | null {
    const variants = this.normalizeWorkspaceVariants(workspacePath);
    const candidates = this.listCandidateFiles(50);

    for (const candidate of candidates) {
      try {
        const head = this.readFileHead(candidate.fullPath, DETECTION_READ_BYTES);
        if (this.containsWorkspaceReference(head, variants)) {
          return candidate;
        }
        if (candidate.size > DETECTION_READ_BYTES) {
          const tail = this.readFileTail(candidate.fullPath, DETECTION_READ_BYTES);
          if (this.containsWorkspaceReference(tail, variants)) {
            return candidate;
          }
        }
      } catch {
        // Ignora arquivo ilegível
      }
    }

    return null;
  }

  private extractWindowedTranscript(candidate: HermesCandidateFile): string {
    const rawTail = this.readFileTail(candidate.fullPath, EXTRACTION_TAIL_BYTES);

    if (candidate.ext === '.md') {
      return rawTail.trim().slice(-MAX_TRANSCRIPT_CHARS);
    }

    if (candidate.ext === '.json') {
      try {
        const parsed = JSON.parse(rawTail) as unknown;
        const formatted = this.extractFromJsonObject(parsed);
        if (formatted) {
          return formatted;
        }
      } catch {
        // Fallback abaixo para janela bruta caso JSON esteja cortado na cauda
      }
      return rawTail.trim().slice(-MAX_TRANSCRIPT_CHARS);
    }

    // .jsonl
    const lines = rawTail.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const entries: string[] = [];

    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        const formatted = this.formatRecordEntry(parsed);
        if (formatted) {
          entries.push(formatted);
        }
      } catch {
        // Ignora linhas não-JSON
      }
    }

    if (entries.length === 0) {
      return rawTail.trim().slice(-MAX_TRANSCRIPT_CHARS);
    }

    return this.windowEntries(entries);
  }

  private extractFromJsonObject(parsed: unknown): string {
    if (Array.isArray(parsed)) {
      const entries = parsed
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => this.formatRecordEntry(item))
        .filter((s) => s.length > 0);
      return entries.length > 0 ? this.windowEntries(entries) : '';
    }

    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      for (const key of ['messages', 'history', 'turns', 'events', 'transcript']) {
        const value = record[key];
        if (Array.isArray(value)) {
          const entries = value
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .map((item) => this.formatRecordEntry(item))
            .filter((s) => s.length > 0);
          if (entries.length > 0) {
            return this.windowEntries(entries);
          }
        } else if (typeof value === 'string' && value.trim().length > 0) {
          return value.trim().slice(-MAX_TRANSCRIPT_CHARS);
        }
      }

      const direct = this.formatRecordEntry(record);
      if (direct) {
        return direct.slice(-MAX_TRANSCRIPT_CHARS);
      }
    }

    return '';
  }

  private formatRecordEntry(record: Record<string, unknown>): string {
    const message =
      record.message && typeof record.message === 'object'
        ? (record.message as Record<string, unknown>)
        : undefined;

    const role =
      (typeof message?.role === 'string' && message.role) ||
      (typeof record.role === 'string' && record.role) ||
      (typeof record.sender === 'string' && record.sender) ||
      (typeof record.type === 'string' && record.type) ||
      '';

    const text = this.extractMessageText(
      message?.content ?? record.content ?? record.text ?? record.output ?? record.summary
    );

    if (!text) return '';
    return role ? `[${role.toUpperCase()}]: ${text}` : text;
  }

  private extractMessageText(content: unknown): string {
    if (typeof content === 'string') {
      return content.trim();
    }
    if (Array.isArray(content)) {
      return content
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
            return (part as Record<string, unknown>).text as string;
          }
          return '';
        })
        .filter((s) => s.length > 0)
        .join(' ')
        .trim();
    }
    return '';
  }

  private windowEntries(entries: string[]): string {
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

    return windowed.join('\n');
  }
}
