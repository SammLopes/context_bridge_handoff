import { z } from 'zod';
import { AnyGraphNodeSchema } from './nodes.js';
import { GraphEdgeSchema } from './edges.js';

export const GitContextSchema = z.object({
  branch: z.string(),
  commit_sha: z.string(),
  is_dirty: z.boolean(),
  uncommitted_files: z.array(z.string()).default([])
});
export type GitContext = z.infer<typeof GitContextSchema>;

export const HandoffSessionSchema = z.object({
  schema_version: z.literal('1.1.0').default('1.1.0'),
  session_id: z.string(),
  timestamp: z.string(),
  workspace_path: z.string(),
  source_agent: z.string(),
  target_agent: z.string(),
  git: GitContextSchema.optional(),
  nodes: z.array(AnyGraphNodeSchema).default([]),
  edges: z.array(GraphEdgeSchema).default([]),
  /**
   * Trecho literal e limpo da conversa de origem, gravado só pelo fallback sem LLM.
   * Substituído a cada handoff (não acumula). Opcional para manter o schema 1.1.0.
   */
  transcript_tail: z.string().optional()
});
export type HandoffSession = z.infer<typeof HandoffSessionSchema>;
