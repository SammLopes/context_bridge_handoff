import { z } from 'zod';

export type NodeType =
  | 'FileNode'
  | 'ConceptNode'
  | 'ErrorNode'
  | 'GoalNode'
  | 'UserNode'
  | 'DecisionNode';

export const BaseNodeSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['FileNode', 'ConceptNode', 'ErrorNode', 'GoalNode', 'UserNode', 'DecisionNode']),
  label: z.string().max(80),
  content_summary: z.string().max(200),
  created_at: z.string(),
  updated_at: z.string(),
  /**
   * `transcript_rules`: nó que o fallback sem LLM tirou da conversa (meta, arquivo lido, erro).
   * Vale só para o ciclo atual: o merge o descarta no handoff seguinte, que gera os seus de novo.
   */
  origin: z.enum(['transcript_rules']).optional()
});

export type BaseNode = z.infer<typeof BaseNodeSchema>;

// FileNode
export const FileNodeStatusSchema = z.enum(['read', 'modified', 'ignored']);
export type FileNodeStatus = z.infer<typeof FileNodeStatusSchema>;

export const FileNodeSchema = BaseNodeSchema.extend({
  type: z.literal('FileNode'),
  status: FileNodeStatusSchema,
  file_path: z.string(),
  diff_stats: z
    .object({
      additions: z.number().default(0),
      deletions: z.number().default(0)
    })
    .optional()
});
export type FileNode = z.infer<typeof FileNodeSchema>;

// ConceptNode
export const FactStatusSchema = z.enum(['active', 'resolved']);
export type FactStatus = z.infer<typeof FactStatusSchema>;

export const ConceptNodeSchema = BaseNodeSchema.extend({
  type: z.literal('ConceptNode'),
  status: FactStatusSchema.default('active'),
  category: z.enum(['architecture', 'dependency', 'business_rule']).optional()
});
export type ConceptNode = z.infer<typeof ConceptNodeSchema>;

// ErrorNode
export const ErrorNodeSchema = BaseNodeSchema.extend({
  type: z.literal('ErrorNode'),
  status: FactStatusSchema.default('active'),
  error_message: z.string().optional(),
  stack_trace_snippet: z.string().optional()
});
export type ErrorNode = z.infer<typeof ErrorNodeSchema>;

// GoalNode
export const GoalStatusSchema = z.enum(['pending', 'in_progress', 'blocked', 'completed']);
export type GoalStatus = z.infer<typeof GoalStatusSchema>;

export const GoalNodeSchema = BaseNodeSchema.extend({
  type: z.literal('GoalNode'),
  status: GoalStatusSchema,
  priority: z.enum(['low', 'medium', 'high']).default('medium')
});
export type GoalNode = z.infer<typeof GoalNodeSchema>;

// UserNode
export const UserNodeStatusSchema = z.enum(['prioritized', 'archived']);
export type UserNodeStatus = z.infer<typeof UserNodeStatusSchema>;

export const UserNodeSchema = BaseNodeSchema.extend({
  type: z.literal('UserNode'),
  status: UserNodeStatusSchema.default('prioritized'),
  injected_prompt: z.string()
});
export type UserNode = z.infer<typeof UserNodeSchema>;

// DecisionNode
export const DecisionStatusSchema = z.enum(['active', 'superseded']);
export type DecisionStatus = z.infer<typeof DecisionStatusSchema>;

export const DecisionNodeSchema = BaseNodeSchema.extend({
  type: z.literal('DecisionNode'),
  status: DecisionStatusSchema.default('active'),
  decision: z.string(),
  rationale: z.string(),
  rejected_alternatives: z.array(z.string()).default([])
});
export type DecisionNode = z.infer<typeof DecisionNodeSchema>;

export const AnyGraphNodeSchema = z.discriminatedUnion('type', [
  FileNodeSchema,
  ConceptNodeSchema,
  ErrorNodeSchema,
  GoalNodeSchema,
  UserNodeSchema,
  DecisionNodeSchema
]);
export type AnyGraphNode = z.infer<typeof AnyGraphNodeSchema>;
