import { BaseAdapter } from './base.adapter.js';
import type { AgentSessionInfo, AgentSpawnConfig } from './adapter.interface.js';

export class GenericCliAdapter extends BaseAdapter {
  public readonly agentName: string;
  public readonly displayName: string;
  private readonly defaultCliCommand: string;
  private readonly argsTemplate?: string[];

  constructor(agentName: string = 'generic', command: string = 'sh', argsTemplate?: string[]) {
    super();
    this.agentName = agentName;
    this.displayName = `Generic CLI (${agentName})`;
    this.defaultCliCommand = command;
    this.argsTemplate = argsTemplate;
  }

  public async detect(_workspacePath: string): Promise<boolean> {
    // Generic adapter atua como fallback universal
    return true;
  }

  public async extract(workspacePath: string): Promise<AgentSessionInfo> {
    return {
      sourceAgent: this.agentName,
      rawTranscript: `Generic CLI session extracted at ${new Date().toISOString()} for ${workspacePath}`,
      lastModified: Date.now(),
    };
  }

  public getSpawnConfig(
    _workspacePath: string,
    contextFilePath: string,
    inlinePrompt?: string
  ): AgentSpawnConfig {
    const promptArg = this.buildShortSpawnPrompt(contextFilePath, inlinePrompt);

    if (this.argsTemplate && this.argsTemplate.length > 0) {
      return {
        command: this.defaultCliCommand,
        args: this.argsTemplate.map((arg) =>
          arg.replace(/\{prompt\}/g, promptArg).replace(/\{contextFile\}/g, contextFilePath)
        ),
      };
    }

    // Modo fallback seguro via shell sem interpolação de string (elimina command injection)
    if (this.defaultCliCommand === 'sh' || this.defaultCliCommand === 'bash') {
      return {
        command: this.defaultCliCommand,
        args: ['-c', 'printf "%s\\n" "$1"', '--', promptArg],
      };
    }

    // Binário CLI customizado: passa o prompt diretamente como argumento posicional
    return {
      command: this.defaultCliCommand,
      args: [promptArg],
    };
  }
}
