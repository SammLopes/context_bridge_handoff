import { BaseAdapter } from './base.adapter.js';
import type { AgentSessionInfo, AgentSpawnConfig } from './adapter.interface.js';

export class GenericCliAdapter extends BaseAdapter {
  public readonly agentName: string;
  public readonly displayName: string;
  private readonly defaultCliCommand: string;

  constructor(agentName: string = 'generic', command: string = 'sh') {
    super();
    this.agentName = agentName;
    this.displayName = `Generic CLI (${agentName})`;
    this.defaultCliCommand = command;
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
    workspacePath: string,
    contextFilePath: string,
    inlinePrompt?: string
  ): AgentSpawnConfig {
    const promptArg = inlinePrompt && inlinePrompt.length <= 150 ? inlinePrompt : `Consuma ${contextFilePath}`;
    return {
      command: this.defaultCliCommand,
      args: ['-c', `echo "${promptArg}"`],
    };
  }
}
