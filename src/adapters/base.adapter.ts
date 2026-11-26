import fs from 'node:fs';
import path from 'node:path';
import type { AgentAdapter, AgentSessionInfo, AgentSpawnConfig } from './adapter.interface.js';

export const MAX_INLINE_PROMPT_LENGTH = 150;
export const MAX_TRANSCRIPT_CHARS = 32_000;

export abstract class BaseAdapter implements AgentAdapter {
  public abstract readonly agentName: string;
  public abstract readonly displayName: string;

  public abstract detect(workspacePath: string): Promise<boolean>;
  public abstract extract(workspacePath: string): Promise<AgentSessionInfo>;

  public async inject(_workspacePath: string, contextFilePath: string): Promise<void> {
    // Validação padrão: assegurar que o arquivo existe
    if (!fs.existsSync(contextFilePath)) {
      throw new Error(`Arquivo de contexto '${contextFilePath}' não encontrado para injeção`);
    }
  }

  public abstract getSpawnConfig(
    workspacePath: string,
    contextFilePath: string,
    inlinePrompt?: string
  ): AgentSpawnConfig;

  /**
   * Constrói um prompt inicial curto respeitando estritamente o limite de 150 caracteres (Artigo II),
   * sempre referenciando o arquivo de contexto relativo `.handoff_context.md`.
   */
  protected buildShortSpawnPrompt(contextFilePath: string, inlinePrompt?: string): string {
    const contextName = path.basename(contextFilePath) || '.handoff_context.md';
    const defaultPrompt = `Retome o trabalho lendo o contexto em ${contextName}`;

    if (!inlinePrompt || inlinePrompt.trim().length === 0) {
      return defaultPrompt.slice(0, MAX_INLINE_PROMPT_LENGTH);
    }

    const cleaned = inlinePrompt.replace(/\s+/g, ' ').trim();
    const suffix = ` (Contexto: ${contextName})`;
    const maxDirectiveLen = MAX_INLINE_PROMPT_LENGTH - suffix.length;

    if (maxDirectiveLen <= 10) {
      return defaultPrompt.slice(0, MAX_INLINE_PROMPT_LENGTH);
    }

    const directivePart =
      cleaned.length <= maxDirectiveLen
        ? cleaned
        : `${cleaned.slice(0, maxDirectiveLen - 3)}...`;

    return `${directivePart}${suffix}`;
  }

  protected readRecentFiles(dir: string, limit: number = 5, extensionFilter?: string): string[] {
    if (!fs.existsSync(dir)) return [];
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files = entries
        .filter((e) => e.isFile() && (!extensionFilter || e.name.endsWith(extensionFilter)))
        .map((e) => {
          const fullPath = path.join(dir, e.name);
          return {
            name: e.name,
            fullPath,
            mtime: fs.statSync(fullPath).mtimeMs,
          };
        })
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, limit)
        .map((e) => e.fullPath);

      return files;
    } catch {
      return [];
    }
  }

  /**
   * Lê apenas a cauda de um arquivo grande (até maxBytes) para evitar carregar logs multi-MB inteiros em memória.
   */
  protected readFileTail(filePath: string, maxBytes: number = 256 * 1024): string {
    const stat = fs.statSync(filePath);
    if (stat.size <= maxBytes) {
      return fs.readFileSync(filePath, 'utf8');
    }

    const fd = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.alloc(maxBytes);
      const startOffset = stat.size - maxBytes;
      fs.readSync(fd, buffer, 0, maxBytes, startOffset);
      const text = buffer.toString('utf8');
      // Descarta a primeira linha possivelmente cortada no meio
      const firstNewline = text.indexOf('\n');
      return firstNewline >= 0 ? text.slice(firstNewline + 1) : text;
    } finally {
      fs.closeSync(fd);
    }
  }

  /**
   * Lê apenas o cabeçalho de um arquivo (até maxBytes) para checagens rápidas de pertencimento de workspace.
   */
  protected readFileHead(filePath: string, maxBytes: number = 64 * 1024): string {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.alloc(maxBytes);
      const bytesRead = fs.readSync(fd, buffer, 0, maxBytes, 0);
      return buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  }
}
