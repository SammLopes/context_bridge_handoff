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

const DEFAULT_TIMEOUT_MS = 60_000;

/** Tempo limite da chamada ao provedor: GCH_TIMEOUT_MS (inteiro positivo, em ms) ou 60 s. */
function providerTimeoutMs(): number {
  const value = Number(process.env.GCH_TIMEOUT_MS);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_TIMEOUT_MS;
}

export interface CompressionExecutionMeta {
  providerUsed: string;
  usedFallback: boolean;
  fallbackReason?: string;
}

export class SemanticCompressionEngine {
  private readonly mergeEngine: MergeEngine;
  private lastExecutionMeta: CompressionExecutionMeta | null = null;

  constructor(
    private readonly providerFactory: ProviderFactory = new ProviderFactory(),
    private readonly credentialsProvider: LayeredCredentialProvider = new LayeredCredentialProvider(),
    private readonly fallback: GitHeuristicFallback = new GitHeuristicFallback()
  ) {
    this.mergeEngine = new MergeEngine();
    this.registerDefaultProviders();
  }

  public getLastExecutionMeta(): CompressionExecutionMeta | null {
    return this.lastExecutionMeta;
  }

  /**
   * Executa a síntese semântica com Structured Output.
   * Se falhar ou não houver credencial/provedor, ativa fallback estático determinístico.
   */
  public async compress(input: CompressionInput): Promise<HandoffSession> {
    try {
      const provider = await this.resolveActiveProvider();
      if (!provider) {
        const requested = process.env.GCH_PROVIDER?.trim();
        this.lastExecutionMeta = {
          providerUsed: 'git-heuristic-fallback',
          usedFallback: true,
          fallbackReason: requested
            ? `Provedor solicitado '${requested}' indisponível ou sem credencial configurada`
            : 'Nenhum provedor LLM disponível',
        };
        return await this.fallback.execute(
          input.workspacePath,
          input.sourceAgent,
          input.targetAgent,
          input.rawTranscript
        );
      }

      const controller = new AbortController();
      const session = await this.withTimeout(
        provider.compress({ ...input, signal: controller.signal }, HandoffSessionSchema),
        controller,
        `Timeout do provedor ${provider.providerName}`
      );
      this.lastExecutionMeta = {
        providerUsed: provider.providerName,
        usedFallback: false,
      };
      return session;
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      this.lastExecutionMeta = {
        providerUsed: 'git-heuristic-fallback',
        usedFallback: true,
        fallbackReason: reason,
      };
      return await this.fallback.execute(
        input.workspacePath,
        input.sourceAgent,
        input.targetAgent,
        input.rawTranscript
      );
    }
  }

  /**
   * Executa a síntese e reconciliação contínua (merge) com a sessão anterior.
   */
  public async merge(input: MergeInput): Promise<HandoffSession> {
    try {
      const provider = await this.resolveActiveProvider();
      if (!provider) {
        const requested = process.env.GCH_PROVIDER?.trim();
        this.lastExecutionMeta = {
          providerUsed: 'git-heuristic-fallback',
          usedFallback: true,
          fallbackReason: requested
            ? `Provedor solicitado '${requested}' indisponível ou sem credencial configurada`
            : 'Nenhum provedor LLM disponível',
        };
        const fallbackSession = await this.fallback.execute(
          input.workspacePath,
          input.sourceAgent,
          input.targetAgent,
          input.rawTranscript
        );
        return this.mergeEngine.reconcileGraph(input.previousSession, fallbackSession);
      }

      const controller = new AbortController();
      const rawMerged = await this.withTimeout(
        // Sem os nós do fallback: o LLM os devolveria sem a marca, e eles ficariam para sempre.
        provider.merge(
          {
            ...input,
            previousSession: this.mergeEngine.withoutTranscriptRuleNodes(input.previousSession),
            signal: controller.signal,
          },
          HandoffSessionSchema
        ),
        controller,
        `Timeout de merge do provedor ${provider.providerName}`
      );

      this.lastExecutionMeta = {
        providerUsed: provider.providerName,
        usedFallback: false,
      };
      return this.mergeEngine.reconcileGraph(input.previousSession, rawMerged);
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      this.lastExecutionMeta = {
        providerUsed: 'git-heuristic-fallback',
        usedFallback: true,
        fallbackReason: reason,
      };
      const fallbackSession = await this.fallback.execute(
        input.workspacePath,
        input.sourceAgent,
        input.targetAgent,
        input.rawTranscript
      );
      return this.mergeEngine.reconcileGraph(input.previousSession, fallbackSession);
    }
  }

  public async resolveActiveProvider(): Promise<LLMProvider | null> {
    // 1. Provedor explicitamente selecionado via env GCH_PROVIDER
    const requested = process.env.GCH_PROVIDER?.trim().toLowerCase();
    if (requested) {
      return this.resolveExplicitProvider(requested);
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
    return new OllamaProvider(process.env.OLLAMA_HOST || 'http://127.0.0.1:11434');
  }

  private async resolveExplicitProvider(name: string): Promise<LLMProvider | null> {
    if (name === 'gemini') {
      const registered = this.tryBuildProvider('gemini');
      if (registered) return registered;
      const key = await this.credentialsProvider.getApiKey('gemini');
      return key ? new GeminiProvider(key) : null;
    }

    if (name === 'anthropic') {
      const registered = this.tryBuildProvider('anthropic');
      if (registered) return registered;
      const key = await this.credentialsProvider.getApiKey('anthropic');
      return key ? new AnthropicProvider(key) : null;
    }

    if (name === 'ollama') {
      return new OllamaProvider(process.env.OLLAMA_HOST || 'http://127.0.0.1:11434');
    }

    return this.tryBuildProvider(name);
  }

  private tryBuildProvider(name: string): LLMProvider | null {
    try {
      return this.providerFactory.getProvider(name);
    } catch {
      return null;
    }
  }

  private registerDefaultProviders(): void {
    // Registra Ollama como provedor padrão local na factory
    this.providerFactory.register(
      new OllamaProvider(process.env.OLLAMA_HOST || 'http://127.0.0.1:11434')
    );
  }

  private async withTimeout<T>(
    promise: Promise<T>,
    controller: AbortController,
    errorMessage: string
  ): Promise<T> {
    let timer: NodeJS.Timeout;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        // Rejeita antes de abortar, para o motivo registrado ser o timeout e não o erro do abort.
        reject(new Error(`${errorMessage} (${providerTimeoutMs()} ms)`));
        controller.abort();
      }, providerTimeoutMs());
    });

    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      clearTimeout(timer!);
    }
  }
}
