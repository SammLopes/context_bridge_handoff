import { describe, it, expect, vi } from 'vitest';
import { SemanticCompressionEngine } from '../src/core/compression/compression.engine.js';
import { ProviderFactory } from '../src/core/compression/provider.factory.js';
import { LayeredCredentialProvider } from '../src/security/credentials.provider.js';
import { GitHeuristicFallback } from '../src/core/compression/fallback.heuristic.js';
import type { LLMProvider, CompressionInput } from '../src/core/compression/provider.interface.js';
import type { HandoffSession } from '../src/types/session.js';

describe('Fase 2: SemanticCompressionEngine & Fallback Heurístico', () => {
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

  it('deve usar o provedor LLM ativo com sucesso', async () => {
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
  });

  it('deve acionar automaticamente o GitHeuristicFallback caso o provedor LLM falhe', async () => {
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
  });
});
