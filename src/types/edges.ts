import { z } from 'zod';

export const EdgeRelationSchema = z.enum([
  'AFFECTED',
  'REQUIRES_MODIFICATION',
  'RESOLVED_IN',
  'MUST_RESPECT',
  'OVERRIDE_FOCUS',
  'BLOCKED_BY',
  'SUPERSEDES',
  'REJECTS'
]);
export type EdgeRelation = z.infer<typeof EdgeRelationSchema>;

export const GraphEdgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  relation: EdgeRelationSchema
});
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;
