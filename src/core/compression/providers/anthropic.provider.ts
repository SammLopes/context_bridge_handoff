import Anthropic from '@anthropic-ai/sdk';
import type { z } from 'zod';
import type { HandoffSession } from '../../../types/session.js';
import type { CompressionInput, MergeInput, LLMProvider } from '../provider.interface.js';
import { EMIT_HANDOFF_TOOL, HANDOFF_SESSION_JSON_SPEC, sanitizeRawSession } from '../schema-prompt.js';

export class AnthropicProvider implements LLMProvider {
  public readonly providerName = 'anthropic';
  public readonly defaultModel: string;
  private readonly client: Anthropic;

  constructor(apiKey: string, model: string = 'claude-3-5-haiku-20241022') {
    if (!apiKey) {
      throw new Error('AnthropicProvider requer uma apiKey válida');
    }
    this.defaultModel = model;
    this.client = new Anthropic({ apiKey });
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

Emita o Grafo de Conhecimento Semântico Transitivo usando a ferramenta emit_handoff_session (ou JSON estrito HandoffSession v1.1.0).`;

    const response = await this.client.messages.create({
      model: this.defaultModel,
      max_tokens: 8192,
      system: `${input.systemPrompt}\n\n${HANDOFF_SESSION_JSON_SPEC}`,
      tools: [EMIT_HANDOFF_TOOL],
      tool_choice: { type: 'tool', name: EMIT_HANDOFF_TOOL.name },
      messages: [{ role: 'user', content: userPrompt }],
    }, { signal: input.signal });

    const parsed = this.extractPayload(response);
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

Reconcilie o grafo anterior com a nova transcrição:
- Atualize status de GoalNode pendentes para completed se realizados;
- Atualize status de ErrorNode ativos para resolved se superados;
- Preserve nós e decisões históricas essenciais;
- Reaproveite IDs existentes sempre que se referirem ao mesmo arquivo ou meta;
- Emita o JSON consolidado usando a ferramenta emit_handoff_session.`;

    const response = await this.client.messages.create({
      model: this.defaultModel,
      max_tokens: 8192,
      system: `${input.systemPrompt}\n\n${HANDOFF_SESSION_JSON_SPEC}`,
      tools: [EMIT_HANDOFF_TOOL],
      tool_choice: { type: 'tool', name: EMIT_HANDOFF_TOOL.name },
      messages: [{ role: 'user', content: userPrompt }],
    }, { signal: input.signal });

    const parsed = this.extractPayload(response);
    const sanitized = sanitizeRawSession(parsed, {
      workspacePath: input.workspacePath,
      sourceAgent: input.sourceAgent,
      targetAgent: input.targetAgent,
    });
    return schema.parse(sanitized);
  }

  private extractPayload(response: Anthropic.Messages.Message): unknown {
    // Resposta cortada no meio: o JSON do grafo viria incompleto.
    if (response.stop_reason === 'max_tokens') {
      throw new Error('AnthropicProvider: resposta cortada por max_tokens; o grafo veio incompleto');
    }
    const contentBlocks = response.content;

    // 1. Preferência: Tool Use estruturado (`emit_handoff_session`)
    const toolBlock = contentBlocks.find(
      (b): b is Anthropic.Messages.ToolUseBlock =>
        b.type === 'tool_use' && b.name === EMIT_HANDOFF_TOOL.name
    );
    if (toolBlock && toolBlock.input) {
      return toolBlock.input;
    }

    // 2. Fallback: bloco de texto JSON
    const textBlock = contentBlocks.find(
      (b): b is Anthropic.Messages.TextBlock => b.type === 'text'
    );
    if (!textBlock) {
      throw new Error('AnthropicProvider: Resposta sem bloco tool_use ou text válido');
    }

    const text = this.extractJson(textBlock.text);
    return JSON.parse(text);
  }

  private extractJson(text: string): string {
    const trimmed = text.trim();
    if (trimmed.startsWith('```json') && trimmed.endsWith('```')) {
      return trimmed.slice(7, -3).trim();
    }
    if (trimmed.startsWith('```') && trimmed.endsWith('```')) {
      return trimmed.slice(3, -3).trim();
    }
    return trimmed;
  }
}
