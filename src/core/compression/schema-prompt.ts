/**
 * Contrato JSON explícito e normalizador defensivo para Structured Outputs
 * dos provedores LLM (Gemini, Anthropic Tool Use, Ollama).
 */

export const HANDOFF_SESSION_JSON_SPEC = `CONTRATO OBRIGATÓRIO DE SAÍDA (HandoffSession v1.1.0):
Retorne estritamente um objeto JSON válido com a seguinte estrutura exata:
{
  "schema_version": "1.1.0",
  "session_id": "<string única>",
  "timestamp": "<ISO-8601 string>",
  "workspace_path": "<caminho absoluto do workspace>",
  "source_agent": "<nome do agente de origem>",
  "target_agent": "<nome do agente de destino>",
  "git": {
    "branch": "<string>",
    "commit_sha": "<string>",
    "is_dirty": <boolean>,
    "uncommitted_files": ["<string>"]
  },
  "nodes": [
    // Cada nó DEVE usar um dos 6 tipos exatos abaixo.
    // LIMITES ESTRITOS: "label" <= 80 chars, "content_summary" <= 200 chars.
    // Campos comuns obrigatórios em todos os nós: id, type, label, content_summary, created_at, updated_at.
    // 1. FileNode:     { id, type: "FileNode", label, content_summary, status: "read"|"modified"|"ignored", file_path, diff_stats?: { additions, deletions }, created_at, updated_at }
    // 2. ConceptNode:  { id, type: "ConceptNode", label, content_summary, status: "active"|"resolved", category?: "architecture"|"dependency"|"business_rule", created_at, updated_at }
    // 3. ErrorNode:    { id, type: "ErrorNode", label, content_summary, status: "active"|"resolved", error_message?, stack_trace_snippet?, created_at, updated_at }
    // 4. GoalNode:     { id, type: "GoalNode", label, content_summary, status: "pending"|"in_progress"|"blocked"|"completed", priority: "low"|"medium"|"high", created_at, updated_at }
    // 5. UserNode:     { id, type: "UserNode", label, content_summary, status: "prioritized"|"archived", injected_prompt, created_at, updated_at }
    // 6. DecisionNode: { id, type: "DecisionNode", label, content_summary, status: "active"|"superseded", decision, rationale, rejected_alternatives: ["..."], created_at, updated_at }
  ],
  "edges": [
    // Cada aresta referencia IDs existentes em "nodes".
    // relation DEVE ser um de: "AFFECTED" | "REQUIRES_MODIFICATION" | "RESOLVED_IN" | "MUST_RESPECT" | "OVERRIDE_FOCUS" | "BLOCKED_BY" | "SUPERSEDES" | "REJECTS"
    { "id": "<string>", "source": "<node.id>", "target": "<node.id>", "relation": "<EdgeRelation>" }
  ]
}`;

export const EMIT_HANDOFF_TOOL = {
  name: 'emit_handoff_session',
  description:
    'Emite o Grafo de Conhecimento Semântico Transitivo no formato estrito HandoffSession v1.1.0.',
  input_schema: {
    type: 'object' as const,
    required: ['schema_version', 'session_id', 'timestamp', 'workspace_path', 'source_agent', 'target_agent', 'nodes', 'edges'],
    properties: {
      schema_version: { type: 'string', enum: ['1.1.0'] },
      session_id: { type: 'string' },
      timestamp: { type: 'string' },
      workspace_path: { type: 'string' },
      source_agent: { type: 'string' },
      target_agent: { type: 'string' },
      git: {
        type: 'object',
        properties: {
          branch: { type: 'string' },
          commit_sha: { type: 'string' },
          is_dirty: { type: 'boolean' },
          uncommitted_files: { type: 'array', items: { type: 'string' } },
        },
        required: ['branch', 'commit_sha', 'is_dirty'],
      },
      nodes: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'type', 'label', 'content_summary', 'created_at', 'updated_at'],
          properties: {
            id: { type: 'string' },
            type: {
              type: 'string',
              enum: ['FileNode', 'ConceptNode', 'ErrorNode', 'GoalNode', 'UserNode', 'DecisionNode'],
            },
            label: { type: 'string', maxLength: 80 },
            content_summary: { type: 'string', maxLength: 200 },
            status: { type: 'string' },
            file_path: { type: 'string' },
            category: { type: 'string', enum: ['architecture', 'dependency', 'business_rule'] },
            error_message: { type: 'string' },
            stack_trace_snippet: { type: 'string' },
            priority: { type: 'string', enum: ['low', 'medium', 'high'] },
            injected_prompt: { type: 'string' },
            decision: { type: 'string' },
            rationale: { type: 'string' },
            rejected_alternatives: { type: 'array', items: { type: 'string' } },
            created_at: { type: 'string' },
            updated_at: { type: 'string' },
          },
        },
      },
      edges: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'source', 'target', 'relation'],
          properties: {
            id: { type: 'string' },
            source: { type: 'string' },
            target: { type: 'string' },
            relation: {
              type: 'string',
              enum: [
                'AFFECTED',
                'REQUIRES_MODIFICATION',
                'RESOLVED_IN',
                'MUST_RESPECT',
                'OVERRIDE_FOCUS',
                'BLOCKED_BY',
                'SUPERSEDES',
                'REJECTS',
              ],
            },
          },
        },
      },
    },
  },
};

export interface SessionSanitizeDefaults {
  workspacePath: string;
  sourceAgent: string;
  targetAgent: string;
}

function truncateText(value: unknown, maxLen: number): unknown {
  if (typeof value !== 'string') return value;
  if (value.length <= maxLen) return value;
  return `${value.slice(0, maxLen - 3)}...`;
}

/**
 * Normaliza defensivamente campos triviais (versão, timestamps, truncamento de label/summary)
 * produzidos por LLMs antes da validação estrita via Zod, sem mascarar erros estruturais graves.
 */
export function sanitizeRawSession(raw: unknown, defaults: SessionSanitizeDefaults): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return raw;
  }

  const now = new Date().toISOString();
  const obj = { ...(raw as Record<string, unknown>) };

  obj.schema_version = '1.1.0';
  if (typeof obj.session_id !== 'string' || obj.session_id.trim().length === 0) {
    obj.session_id = `session-${Date.now()}`;
  }
  if (typeof obj.timestamp !== 'string' || obj.timestamp.trim().length === 0) {
    obj.timestamp = now;
  }
  if (typeof obj.workspace_path !== 'string' || obj.workspace_path.trim().length === 0) {
    obj.workspace_path = defaults.workspacePath;
  }
  if (typeof obj.source_agent !== 'string' || obj.source_agent.trim().length === 0) {
    obj.source_agent = defaults.sourceAgent;
  }
  if (typeof obj.target_agent !== 'string' || obj.target_agent.trim().length === 0) {
    obj.target_agent = defaults.targetAgent;
  }

  if (Array.isArray(obj.nodes)) {
    obj.nodes = obj.nodes.map((node) => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
      const n = { ...(node as Record<string, unknown>) };
      n.label = truncateText(n.label, 80);
      n.content_summary = truncateText(n.content_summary, 200);
      if (typeof n.created_at !== 'string' || !n.created_at) {
        n.created_at = now;
      }
      if (typeof n.updated_at !== 'string' || !n.updated_at) {
        n.updated_at = now;
      }
      return n;
    });
  }

  if (!Array.isArray(obj.edges)) {
    obj.edges = [];
  }

  return obj;
}
