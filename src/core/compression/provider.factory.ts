import type { LLMProvider } from './provider.interface.js';

export class ProviderFactory {
  private readonly providers = new Map<string, LLMProvider>();

  public register(provider: LLMProvider): void {
    this.providers.set(provider.providerName.toLowerCase(), provider);
  }

  public getProvider(name: string): LLMProvider {
    const provider = this.providers.get(name.toLowerCase());
    if (!provider) {
      const available = Array.from(this.providers.keys()).join(', ');
      throw new Error(`Provedor LLM '${name}' não encontrado. Disponíveis: ${available || 'nenhum'}`);
    }
    return provider;
  }

  public listProviders(): string[] {
    return Array.from(this.providers.keys());
  }
}
