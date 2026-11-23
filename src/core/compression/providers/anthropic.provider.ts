import Anthropic from '@anthropic-ai/sdk';
import type { z } from 'zod';
import type { HandoffSession } from '../../../types/session.js';
import type { CompressionInput, MergeInput, LLMProvider } from '../provider.interface.js';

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

  public async compress(input: CompressionInput, schema: z.ZodType<HandoffSession, any, any>): Promise<HandoffSession> {
    const userPrompt = `Workspace: ${input.workspacePath}
Source Agent: ${input.sourceAgent}
Target Agent: ${input.targetAgent}

Raw Transcript:
${input.rawTranscript}

Você deve responder exclusivamente com um bloco JSON válido representando o HandoffSession consolidado, sem preâmbulo ou markdown fora do JSON.`;

    const response = await this.client.messages.create({
      model: this.defaultModel,
      max_tokens: 4096,
      system: input.systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    });

    const contentBlock = response.content[0];
    if (!contentBlock || contentBlock.type !== 'text') {
      throw new Error('AnthropicProvider: Resposta sem bloco de texto válido');
    }

    const text = this.extractJson(contentBlock.text);
    const parsed = JSON.parse(text);
    return schema.parse(parsed);
  }

  public async merge(input: MergeInput, schema: z.ZodType<HandoffSession, any, any>): Promise<HandoffSession> {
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
- Retorne exclusivamente o JSON consolidado estritamente conforme o contrato HandoffSession.`;

    const response = await this.client.messages.create({
      model: this.defaultModel,
      max_tokens: 4096,
      system: input.systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    });

    const contentBlock = response.content[0];
    if (!contentBlock || contentBlock.type !== 'text') {
      throw new Error('AnthropicProvider: Resposta sem bloco de texto válido');
    }

    const text = this.extractJson(contentBlock.text);
    const parsed = JSON.parse(text);
    return schema.parse(parsed);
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
