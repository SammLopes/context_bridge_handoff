import type { z } from 'zod';
import type { HandoffSession } from '../../types/session.js';

export interface CompressionInput {
  rawTranscript: string;
  workspacePath: string;
  sourceAgent: string;
  targetAgent: string;
  systemPrompt: string;
  /** Cancelado pelo engine quando o tempo limite estoura, para a requisição não seguir rodando. */
  signal?: AbortSignal;
}

export interface MergeInput extends CompressionInput {
  previousSession: HandoffSession;
}

export interface LLMProvider {
  readonly providerName: string;
  readonly defaultModel: string;

  /**
   * Executa a extração semântica inicial transformando transcrições de logs em um HandoffSession tipado.
   */
  compress(input: CompressionInput, schema: z.ZodType<HandoffSession, any, any>): Promise<HandoffSession>;

  /**
   * Executa a evolução incremental (merge) do grafo anterior incorporando os novos logs da sessão recente.
   */
  merge(input: MergeInput, schema: z.ZodType<HandoffSession, any, any>): Promise<HandoffSession>;
}
