import { GoogleGenerativeAI } from '@google/generative-ai';
import type { z } from 'zod';
import type { HandoffSession } from '../../../types/session.js';
import type { CompressionInput, MergeInput, LLMProvider } from '../provider.interface.js';
import { HANDOFF_SESSION_JSON_SPEC, sanitizeRawSession } from '../schema-prompt.js';

export class GeminiProvider implements LLMProvider {
  public readonly providerName = 'gemini';
  public readonly defaultModel: string;
  private readonly client: GoogleGenerativeAI;

  constructor(apiKey: string, model: string = 'gemini-3.8-flash') {
    if (!apiKey) {
      throw new Error('GeminiProvider requer uma apiKey válida');
    }
    this.defaultModel = model;
    this.client = new GoogleGenerativeAI(apiKey);
  }

  public async compress(
    input: CompressionInput,
    schema: z.ZodType<HandoffSession, any, any>
  ): Promise<HandoffSession> {
    const generativeModel = this.client.getGenerativeModel({
      model: this.defaultModel,
      generationConfig: {
        responseMimeType: 'application/json',
      },
      systemInstruction: `${input.systemPrompt}\n\n${HANDOFF_SESSION_JSON_SPEC}`,
    });

    const userPrompt = `Workspace: ${input.workspacePath}
Source Agent: ${input.sourceAgent}
Target Agent: ${input.targetAgent}

Raw Transcript:
${input.rawTranscript}

Gere o objeto JSON com o Grafo de Conhecimento Semântico Transitivo estritamente conforme o contrato HandoffSession v1.1.0.`;

    const result = await generativeModel.generateContent(userPrompt, { signal: input.signal });
    const text = result.response.text();
    const parsed = JSON.parse(text);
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
    const generativeModel = this.client.getGenerativeModel({
      model: this.defaultModel,
      generationConfig: {
        responseMimeType: 'application/json',
      },
      systemInstruction: `${input.systemPrompt}\n\n${HANDOFF_SESSION_JSON_SPEC}`,
    });

    const userPrompt = `Workspace: ${input.workspacePath}
Source Agent: ${input.sourceAgent}
Target Agent: ${input.targetAgent}

Estado Anterior do Grafo (PreviousSession):
${JSON.stringify(input.previousSession, null, 2)}

Nova Transcrição Recente:
${input.rawTranscript}

Reconcilie o grafo anterior com a nova transcrição:
- Avance status de GoalNode pendentes para completed se realizados;
- Avance status de ErrorNode ativos para resolved se superados;
- Preserve nós e decisões históricas essenciais;
- Reaproveite IDs existentes sempre que se referirem ao mesmo arquivo ou meta;
- Retorne o JSON consolidado estritamente conforme o contrato HandoffSession v1.1.0.`;

    const result = await generativeModel.generateContent(userPrompt, { signal: input.signal });
    const text = result.response.text();
    const parsed = JSON.parse(text);
    const sanitized = sanitizeRawSession(parsed, {
      workspacePath: input.workspacePath,
      sourceAgent: input.sourceAgent,
      targetAgent: input.targetAgent,
    });
    return schema.parse(sanitized);
  }
}
