import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GeminiProvider } from '../src/core/compression/providers/gemini.provider.js';
import { AnthropicProvider } from '../src/core/compression/providers/anthropic.provider.js';
import { OllamaProvider } from '../src/core/compression/providers/ollama.provider.js';
import { HandoffSessionSchema, type HandoffSession } from '../src/types/session.js';
import type { CompressionInput, MergeInput } from '../src/core/compression/provider.interface.js';

const mockValidSession: HandoffSession = {
  schema_version: '1.1.0',
  session_id: 'session-test-001',
  timestamp: '2026-11-22T20:00:00.000Z',
  workspace_path: '/workspace/test',
  source_agent: 'claude',
  target_agent: 'agy',
  git: {
    branch: 'main',
    commit_sha: '1234567890abcdef',
    is_dirty: false,
    uncommitted_files: [],
  },
  nodes: [
    {
      id: 'goal-1',
      type: 'GoalNode',
      label: 'Setup inicial',
      content_summary: 'Configuração do ambiente',
      status: 'completed',
      priority: 'high',
      created_at: '2026-11-22T20:00:00.000Z',
      updated_at: '2026-11-22T20:00:00.000Z',
    },
  ],
  edges: [],
};

const mockInput: CompressionInput = {
  rawTranscript: 'User: Please implement feature X.\nAssistant: Done.',
  workspacePath: '/workspace/test',
  sourceAgent: 'claude',
  targetAgent: 'agy',
  systemPrompt: 'System instruction prompt',
};

const mockMergeInput: MergeInput = {
  ...mockInput,
  previousSession: mockValidSession,
};

describe('Fase 1: Provedores Concretos de LLM', () => {
  describe('GeminiProvider', () => {
    it('deve exigir apiKey no construtor', () => {
      expect(() => new GeminiProvider('')).toThrow('GeminiProvider requer uma apiKey válida');
    });

    it('deve executar compress() com structured output JSON e validar schema Zod', async () => {
      const provider = new GeminiProvider('fake-gemini-key');

      // Mock generateContent
      const mockGenerateContent = vi.fn().mockResolvedValue({
        response: {
          text: () => JSON.stringify(mockValidSession),
        },
      });

      // @ts-expect-error accessing private client for mocking
      vi.spyOn(provider.client, 'getGenerativeModel').mockReturnValue({
        generateContent: mockGenerateContent,
      });

      const result = await provider.compress(mockInput, HandoffSessionSchema);

      expect(mockGenerateContent).toHaveBeenCalled();
      expect(result.session_id).toBe('session-test-001');
      expect(result.source_agent).toBe('claude');
      expect(result.nodes.length).toBe(1);
    });

    it('deve executar merge() reconciliando estado anterior', async () => {
      const provider = new GeminiProvider('fake-gemini-key');

      const mockGenerateContent = vi.fn().mockResolvedValue({
        response: {
          text: () => JSON.stringify(mockValidSession),
        },
      });

      // @ts-expect-error accessing private client for mocking
      vi.spyOn(provider.client, 'getGenerativeModel').mockReturnValue({
        generateContent: mockGenerateContent,
      });

      const result = await provider.merge(mockMergeInput, HandoffSessionSchema);

      expect(mockGenerateContent).toHaveBeenCalled();
      expect(result.schema_version).toBe('1.1.0');
    });
  });

  describe('AnthropicProvider', () => {
    it('deve exigir apiKey no construtor', () => {
      expect(() => new AnthropicProvider('')).toThrow('AnthropicProvider requer uma apiKey válida');
    });

    it('deve executar compress() com extração de bloco de texto e parse JSON', async () => {
      const provider = new AnthropicProvider('fake-anthropic-key');

      // @ts-expect-error accessing private client for mocking
      vi.spyOn(provider.client.messages, 'create').mockResolvedValue({
        content: [
          {
            type: 'text',
            text: `\`\`\`json\n${JSON.stringify(mockValidSession)}\n\`\`\``,
          },
        ],
      } as any);

      const result = await provider.compress(mockInput, HandoffSessionSchema);

      expect(result.session_id).toBe('session-test-001');
      expect(result.target_agent).toBe('agy');
    });

    it('deve executar merge() e validar o schema', async () => {
      const provider = new AnthropicProvider('fake-anthropic-key');

      // @ts-expect-error accessing private client for mocking
      vi.spyOn(provider.client.messages, 'create').mockResolvedValue({
        content: [
          {
            type: 'text',
            text: JSON.stringify(mockValidSession),
          },
        ],
      } as any);

      const result = await provider.merge(mockMergeInput, HandoffSessionSchema);

      expect(result.session_id).toBe('session-test-001');
    });
  });

  describe('OllamaProvider', () => {
    beforeEach(() => {
      vi.restoreAllMocks();
    });

    it('deve executar compress() chamando o endpoint HTTP do Ollama', async () => {
      const provider = new OllamaProvider('http://localhost:11434', 'qwen2.5:7b');

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          message: {
            content: JSON.stringify(mockValidSession),
          },
        }),
      } as any);

      const result = await provider.compress(mockInput, HandoffSessionSchema);

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:11434/api/chat',
        expect.objectContaining({
          method: 'POST',
        })
      );
      expect(result.session_id).toBe('session-test-001');
    });

    it('deve executar merge() chamando o endpoint do Ollama', async () => {
      const provider = new OllamaProvider('http://localhost:11434', 'qwen2.5:7b');

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          message: {
            content: JSON.stringify(mockValidSession),
          },
        }),
      } as any);

      const result = await provider.merge(mockMergeInput, HandoffSessionSchema);

      expect(result.session_id).toBe('session-test-001');
    });

    it('deve lançar erro se Ollama retornar status não-ok', async () => {
      const provider = new OllamaProvider('http://localhost:11434', 'qwen2.5:7b');

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
      } as any);

      await expect(provider.compress(mockInput, HandoffSessionSchema)).rejects.toThrow(
        'OllamaProvider falhou: status 500'
      );
    });
  });
});
