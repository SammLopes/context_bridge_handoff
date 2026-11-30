import { describe, it, expect, vi, afterEach } from 'vitest';
import { SemanticCompressionEngine } from '../src/core/compression/compression.engine.js';
import { ProviderFactory } from '../src/core/compression/provider.factory.js';
import { LayeredCredentialProvider } from '../src/security/credentials.provider.js';
import { GitHeuristicFallback } from '../src/core/compression/fallback.heuristic.js';
import { GitService } from '../src/core/git.js';
import { HandoffSessionSchema, type HandoffSession } from '../src/types/session.js';
import type { LLMProvider, CompressionInput } from '../src/core/compression/provider.interface.js';

describe('Fase 2: SemanticCompressionEngine & Fallback Heurístico (Hardening)', () => {
  const originalProviderEnv = process.env.GCH_PROVIDER;
  const originalOllamaHost = process.env.OLLAMA_HOST;

  afterEach(() => {
    if (originalProviderEnv === undefined) delete process.env.GCH_PROVIDER;
    else process.env.GCH_PROVIDER = originalProviderEnv;

    if (originalOllamaHost === undefined) delete process.env.OLLAMA_HOST;
    else process.env.OLLAMA_HOST = originalOllamaHost;

    vi.restoreAllMocks();
  });

  const mockValidSession: HandoffSession = {
    schema_version: '1.1.0',
    session_id: 'session-engine-test',
    timestamp: '2026-11-22T20:00:00.000Z',
    workspace_path: '/test/workspace',
    source_agent: 'claude',
    target_agent: 'agy',
    git: { branch: 'main', commit_sha: 'commit-1', is_dirty: false, uncommitted_files: [] },
    nodes: [],
    edges: [],
  };

  const mockInput: CompressionInput = {
    rawTranscript: 'User: Please do X.',
    workspacePath: '/test/workspace',
    sourceAgent: 'claude',
    targetAgent: 'agy',
    systemPrompt: 'System instruction',
  };

  it('deve usar o provedor LLM ativo com sucesso e registrar metadados sem fallback', async () => {
    const mockProvider: LLMProvider = {
      providerName: 'mock-llm',
      defaultModel: 'mock-v1',
      compress: vi.fn().mockResolvedValue(mockValidSession),
      merge: vi.fn().mockResolvedValue(mockValidSession),
    };

    const factory = new ProviderFactory();
    factory.register(mockProvider);

    const creds = new LayeredCredentialProvider();
    vi.spyOn(creds, 'getApiKey').mockResolvedValue('test-key');

    const fallback = new GitHeuristicFallback();
    const fallbackSpy = vi.spyOn(fallback, 'execute');

    const engine = new SemanticCompressionEngine(factory, creds, fallback);
    vi.spyOn(engine, 'resolveActiveProvider').mockResolvedValue(mockProvider);

    const result = await engine.compress(mockInput);

    expect(result.session_id).toBe('session-engine-test');
    expect(fallbackSpy).not.toHaveBeenCalled();
    expect(engine.getLastExecutionMeta()).toEqual({
      providerUsed: 'mock-llm',
      usedFallback: false,
    });
  });

  it('deve acionar automaticamente o GitHeuristicFallback e registrar fallbackReason quando o LLM falhar', async () => {
    const failingProvider: LLMProvider = {
      providerName: 'failing-llm',
      defaultModel: 'failing-v1',
      compress: vi.fn().mockRejectedValue(new Error('Network connection error')),
      merge: vi.fn().mockRejectedValue(new Error('Network connection error')),
    };

    const factory = new ProviderFactory();
    const creds = new LayeredCredentialProvider();
    const fallback = new GitHeuristicFallback();

    const fallbackResult: HandoffSession = {
      ...mockValidSession,
      session_id: 'fallback-session-123',
    };
    const fallbackSpy = vi.spyOn(fallback, 'execute').mockResolvedValue(fallbackResult);

    const engine = new SemanticCompressionEngine(factory, creds, fallback);
    vi.spyOn(engine, 'resolveActiveProvider').mockResolvedValue(failingProvider);

    const result = await engine.compress(mockInput);

    expect(result.session_id).toBe('fallback-session-123');
    expect(fallbackSpy).toHaveBeenCalled();
    expect(engine.getLastExecutionMeta()).toEqual({
      providerUsed: 'git-heuristic-fallback',
      usedFallback: true,
      fallbackReason: 'Network connection error',
    });
  });

  it('deve respeitar GCH_PROVIDER=anthropic|gemini|ollama ao resolver o provedor ativo', async () => {
    const creds = new LayeredCredentialProvider();
    vi.spyOn(creds, 'getApiKey').mockImplementation(async (name) => {
      if (name === 'gemini') return 'fake-gemini';
      if (name === 'anthropic') return 'fake-anthropic';
      return null;
    });

    const engine = new SemanticCompressionEngine(new ProviderFactory(), creds, new GitHeuristicFallback());

    process.env.GCH_PROVIDER = 'anthropic';
    const anthropic = await engine.resolveActiveProvider();
    expect(anthropic?.providerName).toBe('anthropic');

    process.env.GCH_PROVIDER = 'gemini';
    const gemini = await engine.resolveActiveProvider();
    expect(gemini?.providerName).toBe('gemini');

    process.env.GCH_PROVIDER = 'ollama';
    process.env.OLLAMA_HOST = 'http://192.168.1.50:11434';
    const ollama = await engine.resolveActiveProvider();
    expect(ollama?.providerName).toBe('ollama');
    expect((ollama as any).host).toBe('http://192.168.1.50:11434');
  });

  it('GitHeuristicFallback deve truncar caminhos longos (> 80 chars) garantindo conformidade estrita com HandoffSessionSchema', async () => {
    const deepPath =
      'packages/services/authentication/internal/strategies/oauth2/providers/enterprise/very-long-module-name-handler.ts';
    expect(deepPath.length).toBeGreaterThan(80);

    const gitService = new GitService();
    vi.spyOn(gitService, 'getContext').mockResolvedValue({
      branch: 'feat/deep-path',
      commit_sha: 'abc1234',
      is_dirty: true,
      uncommitted_files: [deepPath],
    });
    vi.spyOn(gitService, 'getRecentCommits').mockResolvedValue([
      'abc1234 feat: add deep module',
      'def5678 chore: setup workspace',
    ]);

    const fallback = new GitHeuristicFallback(gitService);
    const session = await fallback.execute('/tmp/workspace', 'claude', 'agy');

    const validated = HandoffSessionSchema.parse(session);
    const fileNode = validated.nodes.find((n) => n.type === 'FileNode');
    expect(fileNode).toBeDefined();
    expect(fileNode!.label.length).toBeLessThanOrEqual(80);
    expect(fileNode!.content_summary.length).toBeLessThanOrEqual(200);
    expect(validated.nodes.some((n) => n.id === 'concept-recent-commits')).toBe(true);
  });

  describe('Timeout do provedor (C3)', () => {
    const originalTimeout = process.env.GCH_TIMEOUT_MS;
    afterEach(() => {
      if (originalTimeout === undefined) delete process.env.GCH_TIMEOUT_MS;
      else process.env.GCH_TIMEOUT_MS = originalTimeout;
      vi.useRealTimers();
    });

    function buildEngine(provider: LLMProvider) {
      const fallback = new GitHeuristicFallback();
      vi.spyOn(fallback, 'execute').mockResolvedValue(mockValidSession);
      const engine = new SemanticCompressionEngine(new ProviderFactory(), new LayeredCredentialProvider(), fallback);
      vi.spyOn(engine, 'resolveActiveProvider').mockResolvedValue(provider);
      return engine;
    }

    it('deve abortar a requisição do provedor ao estourar GCH_TIMEOUT_MS e cair no fallback', async () => {
      process.env.GCH_TIMEOUT_MS = '50';
      let received: AbortSignal | undefined;
      const hanging = (input: CompressionInput) =>
        new Promise<HandoffSession>((_, reject) => {
          received = input.signal;
          input.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      const engine = buildEngine({ providerName: 'lento', defaultModel: 'x', compress: hanging, merge: hanging });

      await engine.compress(mockInput);

      expect(received?.aborted).toBe(true);
      expect(engine.getLastExecutionMeta()).toMatchObject({ usedFallback: true });
      expect(engine.getLastExecutionMeta()?.fallbackReason).toContain('Timeout');
    });

    it('deve esperar até 60 s por padrão (o provedor que responde em 30 s não cai no fallback)', async () => {
      delete process.env.GCH_TIMEOUT_MS;
      vi.useFakeTimers();
      const slow = () => new Promise<HandoffSession>((resolve) => setTimeout(() => resolve(mockValidSession), 30_000));
      const engine = buildEngine({ providerName: 'lento', defaultModel: 'x', compress: slow, merge: slow });

      const pending = engine.compress(mockInput);
      await vi.advanceTimersByTimeAsync(30_000);
      await pending;

      expect(engine.getLastExecutionMeta()).toEqual({ providerUsed: 'lento', usedFallback: false });
    });
  });
});
