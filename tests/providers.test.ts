import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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
  const originalOllamaHost = process.env.OLLAMA_HOST;

  afterEach(() => {
    if (originalOllamaHost === undefined) delete process.env.OLLAMA_HOST;
    else process.env.OLLAMA_HOST = originalOllamaHost;
  });

  describe('GeminiProvider', () => {
    it('deve exigir apiKey no construtor', () => {
      expect(() => new GeminiProvider('')).toThrow('GeminiProvider requer uma apiKey válida');
    });

    it('deve executar compress() injetando contrato JSON no systemInstruction e validar schema Zod', async () => {
      const provider = new GeminiProvider('fake-gemini-key');

      const mockGenerateContent = vi.fn().mockResolvedValue({
        response: {
          text: () => JSON.stringify(mockValidSession),
        },
      });

      // @ts-expect-error accessing private client for mocking
      const getModelSpy = vi.spyOn(provider.client, 'getGenerativeModel').mockReturnValue({
        generateContent: mockGenerateContent,
      });

      const result = await provider.compress(mockInput, HandoffSessionSchema);

      expect(getModelSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          systemInstruction: expect.stringContaining('HandoffSession v1.1.0'),
        })
      );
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

    it('deve usar Tool Use nativo (emit_handoff_session) quando retornado pela API', async () => {
      const provider = new AnthropicProvider('fake-anthropic-key');

      // @ts-expect-error accessing private client for mocking
      const createSpy = vi.spyOn(provider.client.messages, 'create').mockResolvedValue({
        content: [
          {
            type: 'tool_use',
            id: 'toolu_123',
            name: 'emit_handoff_session',
            input: mockValidSession,
          },
        ],
      } as any);

      const result = await provider.compress(mockInput, HandoffSessionSchema);

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          tool_choice: { type: 'tool', name: 'emit_handoff_session' },
          tools: expect.arrayContaining([
            expect.objectContaining({ name: 'emit_handoff_session' }),
          ]),
        }),
        { signal: undefined }
      );
      expect(result.session_id).toBe('session-test-001');
    });

    it('deve executar compress() com fallback de bloco de texto JSON', async () => {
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

    it('deve respeitar OLLAMA_HOST como default do construtor', () => {
      process.env.OLLAMA_HOST = 'http://10.0.0.2:11434/';
      const provider = new OllamaProvider();
      expect(provider.host).toBe('http://10.0.0.2:11434');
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

  describe('Cancelamento e corte de resposta (C3)', () => {
    it('Anthropic: deve repassar o signal e pedir até 8192 tokens', async () => {
      const provider = new AnthropicProvider('fake-anthropic-key');
      const controller = new AbortController();
      // @ts-expect-error accessing private client for mocking
      const createSpy = vi.spyOn(provider.client.messages, 'create').mockResolvedValue({
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 't1', name: 'emit_handoff_session', input: mockValidSession }],
      } as any);

      await provider.compress({ ...mockInput, signal: controller.signal }, HandoffSessionSchema);

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({ max_tokens: 8192 }),
        { signal: controller.signal }
      );
    });

    it('Anthropic: deve falhar explicitamente quando a resposta é cortada por max_tokens', async () => {
      const provider = new AnthropicProvider('fake-anthropic-key');
      // @ts-expect-error accessing private client for mocking
      vi.spyOn(provider.client.messages, 'create').mockResolvedValue({
        stop_reason: 'max_tokens',
        content: [{ type: 'tool_use', id: 't1', name: 'emit_handoff_session', input: { nodes: [] } }],
      } as any);

      await expect(provider.merge(mockMergeInput, HandoffSessionSchema)).rejects.toThrow(/max_tokens/);
    });

    it('Gemini: deve repassar o signal ao generateContent', async () => {
      const provider = new GeminiProvider('fake-gemini-key');
      const controller = new AbortController();
      const generateContent = vi.fn().mockResolvedValue({ response: { text: () => JSON.stringify(mockValidSession) } });
      // @ts-expect-error accessing private client for mocking
      vi.spyOn(provider.client, 'getGenerativeModel').mockReturnValue({ generateContent } as any);

      await provider.compress({ ...mockInput, signal: controller.signal }, HandoffSessionSchema);

      expect(generateContent).toHaveBeenCalledWith(expect.any(String), { signal: controller.signal });
    });

    it('Ollama: deve repassar o signal ao fetch', async () => {
      const provider = new OllamaProvider('http://localhost:11434', 'qwen2.5:7b');
      const controller = new AbortController();
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ message: { content: JSON.stringify(mockValidSession) } }),
      } as any);

      await provider.merge({ ...mockMergeInput, signal: controller.signal }, HandoffSessionSchema);

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:11434/api/chat',
        expect.objectContaining({ signal: controller.signal })
      );
    });
  });

  describe('Ollama fora do ar (D3)', () => {
    it('deve dizer que o Ollama está fora do ar, com o host e a causa', async () => {
      const provider = new OllamaProvider('http://localhost:11434', 'qwen2.5:7b');
      globalThis.fetch = vi
        .fn()
        .mockRejectedValue(new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:11434') }));

      await expect(provider.compress(mockInput, HandoffSessionSchema)).rejects.toThrow(
        'Ollama fora do ar em http://localhost:11434 (connect ECONNREFUSED 127.0.0.1:11434)'
      );
      await expect(provider.merge(mockMergeInput, HandoffSessionSchema)).rejects.toThrow('Ollama fora do ar');
    });

    it('não troca o erro de cancelamento pelo timeout do engine', async () => {
      const provider = new OllamaProvider('http://localhost:11434', 'qwen2.5:7b');
      const controller = new AbortController();
      controller.abort();
      globalThis.fetch = vi.fn().mockRejectedValue(new DOMException('aborted', 'AbortError'));

      await expect(
        provider.compress({ ...mockInput, signal: controller.signal }, HandoffSessionSchema)
      ).rejects.toThrow('aborted');
    });
  });
});
