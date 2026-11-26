import type { AgentAdapter } from './adapter.interface.js';
import { ClaudeAdapter } from './claude.adapter.js';
import { AgyAdapter } from './agy.adapter.js';
import { HermesAdapter } from './hermes.adapter.js';
import { GenericCliAdapter } from './generic.adapter.js';

export class AdapterFactory {
  private readonly adapters = new Map<string, AgentAdapter>();

  constructor() {
    this.registerDefaults();
  }

  public register(adapter: AgentAdapter): void {
    this.adapters.set(adapter.agentName.toLowerCase(), adapter);
  }

  public getAdapter(name: string): AgentAdapter {
    const adapter = this.adapters.get(name.toLowerCase());
    if (!adapter) {
      const available = Array.from(this.adapters.keys()).join(', ');
      throw new Error(`Adaptador de agente '${name}' não encontrado. Disponíveis: ${available}`);
    }
    return adapter;
  }

  public listAdapters(): AgentAdapter[] {
    return Array.from(this.adapters.values());
  }

  public async autoDetectSource(workspacePath: string): Promise<AgentAdapter> {
    // 1. Testa Claude Code
    const claude = this.adapters.get('claude');
    if (claude && (await claude.detect(workspacePath))) {
      return claude;
    }

    // 2. Testa Antigravity CLI
    const agy = this.adapters.get('agy');
    if (agy && (await agy.detect(workspacePath))) {
      return agy;
    }

    // 3. Testa Hermes CLI
    const hermes = this.adapters.get('hermes');
    if (hermes && (await hermes.detect(workspacePath))) {
      return hermes;
    }

    // 4. Fallback genérico
    return this.adapters.get('generic') || new GenericCliAdapter();
  }

  private registerDefaults(): void {
    this.register(new ClaudeAdapter());
    this.register(new AgyAdapter());
    this.register(new HermesAdapter());
    this.register(new GenericCliAdapter());
  }
}
