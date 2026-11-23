import type { HandoffSession } from '../../types/session.js';
import { HandoffSessionSchema } from '../../types/session.js';
import type { CompressionInput, MergeInput, LLMProvider } from './provider.interface.js';
import { ProviderFactory } from './provider.factory.js';
import { LayeredCredentialProvider } from '../../security/credentials.provider.js';
import { GitHeuristicFallback } from './fallback.heuristic.js';
import { MergeEngine } from './merge.engine.js';
import { GeminiProvider } from './providers/gemini.provider.js';
import { AnthropicProvider } from './providers/anthropic.provider.js';
import { OllamaProvider } from './providers/ollama.provider.js';

export class SemanticCompressionEngine {
  private readonly mergeEngine: MergeEngine;

  constructor(
    private readonly providerFactory: ProviderFactory = new ProviderFactory(),
    private readonly credentialsProvider: LayeredCredentialProvider = new LayeredCredentialProvider(),
    private readonly fallback: GitHeuristicFallback = new GitHeuristicFallback()
  ) {
    this.mergeEngine = new MergeEngine();
    this.registerDefaultProviders();
  }

  /**
   * Executa a síntese semântica com Structured Output.
   * Se falhar ou não houver credencial/provedor, ativa fallback estático determinístico.
   */
  public async compress(input: CompressionInput): Promise<HandoffSession> {
    try {
      const provider = await this.resolveActiveProvider();
      if (!provider) {
        return await this.fallback.execute(input.workspacePath, input.sourceAgent, input.targetAgent);
      }

      // Timeout de segurança de 8 segundos
      return await this.withTimeout(
        provider.compress(input, HandoffSessionSchema),
        8000,
        `Timeout do provedor ${provider.providerName}`
      );
    } catch {
      return await this.fallback.execute(input.workspacePath, input.sourceAgent, input.targetAgent);
    }
  }

  /**
   * Executa a síntese e reconciliação contínua (merge) com a sessão anterior.
   */
  public async merge(input: MergeInput): Promise<HandoffSession> {
    try {
      const provider = await this.resolveActiveProvider();
      if (!provider) {
        const fallbackSession = await this.fallback.execute(
          input.workspacePath,
          input.sourceAgent,
          input.targetAgent
        );
        return this.mergeEngine.reconcileGraph(input.previousSession, fallbackSession);
      }

      const rawMerged = await this.withTimeout(
        provider.merge(input, HandoffSessionSchema),
        8000,
        `Timeout de merge do provedor ${provider.providerName}`
      );

      return this.mergeEngine.reconcileGraph(input.previousSession, rawMerged);
    } catch {
      const fallbackSession = await this.fallback.execute(
        input.workspacePath,
        input.sourceAgent,
        input.targetAgent
      );
      return this.mergeEngine.reconcileGraph(input.previousSession, fallbackSession);
    }
  }

  public async resolveActiveProvider(): Promise<LLMProvider | null> {
    // 1. Provedor explicitamente selecionado via env GCH_PROVIDER
    const requested = process.env.GCH_PROVIDER?.toLowerCase();
    if (requested) {
      const provider = this.tryBuildProvider(requested);
      if (provider) return provider;
    }

    // 2. Gemini
    const geminiKey = await this.credentialsProvider.getApiKey('gemini');
    if (geminiKey) {
      return new GeminiProvider(geminiKey);
    }

    // 3. Anthropic
    const anthropicKey = await this.credentialsProvider.getApiKey('anthropic');
    if (anthropicKey) {
      return new AnthropicProvider(anthropicKey);
    }

    // 4. Ollama (offline local)
    return new OllamaProvider();
  }

  private tryBuildProvider(name: string): LLMProvider | null {
    try {
      return this.providerFactory.getProvider(name);
    } catch {
      return null;
    }
  }

  private registerDefaultProviders(): void {
    // Registra Ollama como provedor padrão local
    this.providerFactory.register(new OllamaProvider());
  }

  private async withTimeout<T>(promise: Promise<T>, ms: number, errorMessage: string): Promise<T> {
    let timer: NodeJS.Timeout;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(errorMessage)), ms);
    });

    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      clearTimeout(timer!);
    }
  }
}
