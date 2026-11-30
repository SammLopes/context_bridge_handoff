import type { z } from 'zod';
import type { HandoffSession } from '../../../types/session.js';
import type { CompressionInput, MergeInput, LLMProvider } from '../provider.interface.js';
import { HANDOFF_SESSION_JSON_SPEC, sanitizeRawSession } from '../schema-prompt.js';

export class OllamaProvider implements LLMProvider {
  public readonly providerName = 'ollama';
  public readonly defaultModel: string;
  public readonly host: string;

  constructor(
    host: string = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434',
    model: string = 'qwen2.5-coder:7b'
  ) {
    this.host = host.replace(/\/$/, '');
    this.defaultModel = model;
  }

  public async compress(
    input: CompressionInput,
    schema: z.ZodType<HandoffSession, any, any>
  ): Promise<HandoffSession> {
    const userPrompt = `Workspace: ${input.workspacePath}
Source Agent: ${input.sourceAgent}
Target Agent: ${input.targetAgent}

Raw Transcript:
${input.rawTranscript}

Você deve gerar exclusivamente um objeto JSON estritamente conforme o contrato HandoffSession v1.1.0.`;

    const response = await this.fetchChat({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.defaultModel,
        messages: [
          { role: 'system', content: `${input.systemPrompt}\n\n${HANDOFF_SESSION_JSON_SPEC}` },
          { role: 'user', content: userPrompt },
        ],
        format: 'json',
        stream: false,
      }),
      signal: input.signal,
    });

    if (!response.ok) {
      throw new Error(`OllamaProvider falhou: status ${response.status} ${response.statusText}`);
    }

    const data = (await response.json()) as { message?: { content?: string } };
    const content = data.message?.content;
    if (!content) {
      throw new Error('OllamaProvider retornou payload sem conteúdo');
    }

    const parsed = JSON.parse(content);
    const sanitized = sanitizeRawSession(parsed, {
      workspacePath: input.workspacePath,
      sourceAgent: input.sourceAgent,
      targetAgent: input.targetAgent,
    });
    return schema.parse(sanitized);
  }

  public async merge(
    input: MergeInput,
    schema: z.ZodType<HandoffSession, any, any>
  ): Promise<HandoffSession> {
    const userPrompt = `Workspace: ${input.workspacePath}
Source Agent: ${input.sourceAgent}
Target Agent: ${input.targetAgent}

Estado Anterior do Grafo (PreviousSession):
${JSON.stringify(input.previousSession, null, 2)}

Nova Transcrição Recente:
${input.rawTranscript}

Reconcilie o grafo anterior com a nova transcrição conforme as regras de negócio e retorne exclusivamente o JSON de HandoffSession v1.1.0.`;

    const response = await this.fetchChat({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.defaultModel,
        messages: [
          { role: 'system', content: `${input.systemPrompt}\n\n${HANDOFF_SESSION_JSON_SPEC}` },
          { role: 'user', content: userPrompt },
        ],
        format: 'json',
        stream: false,
      }),
      signal: input.signal,
    });

    if (!response.ok) {
      throw new Error(`OllamaProvider falhou: status ${response.status} ${response.statusText}`);
    }

    const data = (await response.json()) as { message?: { content?: string } };
    const content = data.message?.content;
    if (!content) {
      throw new Error('OllamaProvider retornou payload sem conteúdo');
    }

    const parsed = JSON.parse(content);
    const sanitized = sanitizeRawSession(parsed, {
      workspacePath: input.workspacePath,
      sourceAgent: input.sourceAgent,
      targetAgent: input.targetAgent,
    });
    return schema.parse(sanitized);
  }

  /** POST em /api/chat; falha de conexão vira erro que diz que o Ollama está fora do ar. */
  private async fetchChat(init: RequestInit): Promise<Response> {
    try {
      return await fetch(`${this.host}/api/chat`, init);
    } catch (error) {
      if (init.signal?.aborted) throw error;
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : String(error);
      throw new Error(`Ollama fora do ar em ${this.host} (${cause})`);
    }
  }
}
