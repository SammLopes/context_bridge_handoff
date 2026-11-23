import fs from 'node:fs';
import path from 'node:path';
import type { AgentAdapter, AgentSessionInfo, AgentSpawnConfig } from './adapter.interface.js';

export abstract class BaseAdapter implements AgentAdapter {
  public abstract readonly agentName: string;
  public abstract readonly displayName: string;

  public abstract detect(workspacePath: string): Promise<boolean>;
  public abstract extract(workspacePath: string): Promise<AgentSessionInfo>;

  public async inject(workspacePath: string, contextFilePath: string): Promise<void> {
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

  protected readRecentFiles(dir: string, limit: number = 5): string[] {
    if (!fs.existsSync(dir)) return [];
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      return entries
        .filter((e) => e.isFile())
        .map((e) => ({
          name: e.name,
          fullPath: path.join(dir, e.name),
          mtime: fs.statSync(path.join(dir, e.name)).mtimeMs,
        }))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, limit)
        .map((e) => e.fullPath);
    } catch {
      return [];
    }
  }
}
