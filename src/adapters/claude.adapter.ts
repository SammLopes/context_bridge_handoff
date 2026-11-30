import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { BaseAdapter, MAX_TRANSCRIPT_CHARS } from './base.adapter.js';
import type { AgentSessionInfo, AgentSpawnConfig } from './adapter.interface.js';

/**
 * Nome da pasta que o Claude Code cria em ~/.claude/projects para um workspace:
 * todo caractere fora de [a-zA-Z0-9] (inclusive `_` e `.`) vira `-`.
 * shortcut: caminhos muito longos, que o Claude Code encurta com hash, não casam; tratar se aparecer.
 */
export function projectDirName(workspacePath: string): string {
  return path.resolve(workspacePath).replace(/[^a-zA-Z0-9]/g, '-');
}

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
      if (fs.existsSync(path.join(projectsDir, projectDirName(workspacePath)))) {
        return true;
      }
    }

    return false;
  }

  public async extract(workspacePath: string): Promise<AgentSessionInfo> {
    let transcript = '';
    const projectsDir = path.join(this.baseClaudeDir, 'projects');

    if (fs.existsSync(projectsDir)) {
      const latestProjectDir = path.join(projectsDir, projectDirName(workspacePath));

      if (fs.existsSync(latestProjectDir)) {
        // Filtra preferencialmente arquivos .jsonl de sessão do Claude Code
        const jsonlFiles = this.readRecentFiles(latestProjectDir, 2, '.jsonl');
        const targetFiles = jsonlFiles.length > 0 ? jsonlFiles : this.readRecentFiles(latestProjectDir, 1);

        if (targetFiles.length > 0) {
          try {
            transcript = this.extractWindowedClaudeJsonl(targetFiles[0]);
          } catch {
            // Segue para fallback descritivo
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
    _workspacePath: string,
    contextFilePath: string,
    inlinePrompt?: string
  ): AgentSpawnConfig {
    // Modo interativo: prompt inicial curto (<= 150 chars) como argumento posicional no `claude "<prompt>"`
    const prompt = this.buildShortSpawnPrompt(contextFilePath, inlinePrompt);
    return {
      command: 'claude',
      args: [prompt],
    };
  }

  private extractWindowedClaudeJsonl(filePath: string): string {
    // O fim do .jsonl costuma ser quase só ferramenta e anexos: a janela de leitura dobra
    // até juntar MAX_TRANSCRIPT_CHARS de texto de conversa ou chegar ao começo do arquivo.
    const fileSize = fs.statSync(filePath).size;
    let readBytes = 256 * 1024;
    let rawTail: string;
    let extractedEntries: string[];
    for (;;) {
      rawTail = this.readFileTail(filePath, readBytes);
      extractedEntries = this.parseClaudeEntries(rawTail);
      const textChars = extractedEntries.reduce((sum, entry) => sum + entry.length + 1, 0);
      if (textChars >= MAX_TRANSCRIPT_CHARS || readBytes >= fileSize) break;
      readBytes *= 2;
    }

    if (extractedEntries.length === 0) {
      return rawTail.slice(-MAX_TRANSCRIPT_CHARS);
    }

    const windowed: string[] = [];
    let totalChars = 0;
    for (let i = extractedEntries.length - 1; i >= 0; i--) {
      const entry = extractedEntries[i];
      if (totalChars + entry.length > MAX_TRANSCRIPT_CHARS) {
        // A entrada que não cabe inteira (ex.: o resumo de uma compactação) completa a janela
        // com o seu final, mantendo a tag do papel e marcando o corte com `…`.
        const tag = /^\[[A-Z]+\]: /.exec(entry)?.[0] ?? '';
        const prefix = `${tag}… `;
        const keep = MAX_TRANSCRIPT_CHARS - totalChars - prefix.length;
        if (keep > 0) {
          windowed.unshift(`${prefix}${entry.slice(tag.length).slice(-keep)}`);
        }
        break;
      }
      windowed.unshift(entry);
      totalChars += entry.length + 1;
    }

    return windowed.join('\n');
  }

  /** Entradas `[ROLE]: texto` do trecho lido do .jsonl, na ordem do arquivo. */
  private parseClaudeEntries(rawTail: string): string[] {
    const lines = rawTail.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const extractedEntries: string[] = [];

    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        // Só conversa: `system`, `attachment` e afins são ruído do harness, e `isMeta` é
        // conteúdo injetado pelo Claude Code (ex.: texto de skill), não fala do usuário.
        const role = parsed.type;
        if ((role !== 'user' && role !== 'assistant') || parsed.isMeta === true) continue;

        const message = parsed.message as Record<string, unknown> | undefined;
        const text = this.extractMessageText(message?.content);
        if (text) {
          extractedEntries.push(`[${role.toUpperCase()}]: ${text}`);
        }
      } catch {
        // Ignora linhas não-JSON
      }
    }

    return extractedEntries;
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
}
