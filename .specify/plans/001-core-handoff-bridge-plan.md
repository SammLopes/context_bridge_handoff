# Technical Architecture & Interface Plan: Context Handoff Bridge (GCH) Core v1.1

**Spec Reference:** [`SPEC-001`](../specs/001-core-handoff-bridge.md)  
**Constitutional Alignment:** Artigos I–VII da [Constitution](../memory/constitution.md) (Artigo VII — SDD & TDD Compliance)  
**Author:** Docs-Canvas (System Architect)  
**Version:** 1.1.0 | **Status:** APPROVED

---

## 1. System Architecture & Module Boundaries

O **Context Handoff Bridge (GCH) v1.1.0** adota uma arquitetura modular em camadas com fronteiras estritas entre interface (CLI/TUI e MCP), orquestração de domínio (`HandoffEngine`), adaptadores de agentes (`AdapterFactory`/`BaseAdapter`), síntese semântica polimórfica (`LLMProvider` + `MergeEngine` + `GitHeuristicFallback`), hidratação determinística (`HydrationEngine` + `TokenBudgetManager` de 45.000 tokens / 4 Tiers) e segurança/supervisão POSIX (`CryptoService`, `LayeredCredentialProvider`, `GitService`, `SessionStore`, `ProcessSupervisor`).

```mermaid
flowchart LR
    Operator["Human Operator / Agent Client"] --> CLI["HandoffCLI & InteractiveTUI"]
    Operator --> MCP["HandoffMCPServer (stdio)"]

    CLI --> Engine["HandoffEngine (prepare / commit / launch)"]
    MCP --> Engine

    Engine --> Adapters["AdapterFactory (claude, agy, generic)"]
    Engine --> Git["GitService (porcelain / drift / exclude)"]
    Engine --> Compression["SemanticCompressionEngine"]
    Engine --> Store["SessionStore (latest.json atomic)"]
    Engine --> Hydration["HydrationEngine & TokenBudgetManager (45k / 4 Tiers)"]
    Engine --> Supervisor["ProcessSupervisor (SIGINT / SIGTERM / cleanup)"]

    Compression --> Factory["ProviderFactory"]
    Compression --> Creds["LayeredCredentialProvider"]
    Compression --> Merge["MergeEngine"]
    Compression --> Fallback["GitHeuristicFallback"]

    Factory --> Gemini["GeminiProvider"]
    Factory --> Anthropic["AnthropicProvider"]
    Factory --> Ollama["OllamaProvider"]
    Creds --> Crypto["CryptoService (AES-256-GCM / PBKDF2)"]
```

### Fronteiras Arquiteturais e Invariantes
* **Dual-Interface First-Class (Artigo III):** `HandoffCLI` (Commander + `InteractiveTUI` via `@clack/prompts`) e `HandoffMCPServer` (`@modelcontextprotocol/sdk` sobre `stdio`) delegam exclusivamente ao `HandoffEngine`, sem duplicação de regra de negócio.
* **Orquestração em 3 Etapas (`HandoffEngine`):**
  1. `prepareHandoff()`: carrega `latest.json`, valida *branch drift* (bloqueando com `[Strict Git]` sob `--strict-git` ou `GCH_STRICT_GIT=true`), detecta/seleciona adaptadores, extrai transcrição (`<= 32.000` chars), executa `compress()` ou `merge()` (timeout 8s com fallback para `GitHeuristicFallback` + `MergeEngine`) e injeta `UserNode` opcional.
  2. `commitAndHydrate()`: aplica curadoria preservando incondicionalmente Tier 1 (`UserNode` + `DecisionNode` ativos) e removendo arestas órfãs, isola `.handoff_context.md` e `.handoff/` em `.git/info/exclude`, grava `latest.json` atomicamente, gera `.handoff_context.md` (`0600`) e invoca `targetAdapter.inject()`.
  3. `launchAgent()`: obtém `AgentSpawnConfig`, faz `spawn` com `HANDOFF_CONTEXT_FILE` no `env` e delega o ciclo de vida ao `ProcessSupervisor` (suportando loop reverso `A ➔ B ➔ A` na TUI ao `exitCode === 0`).

---

## 2. Shared Interface Contracts (Immutable during parallel run)

> [!IMPORTANT]
> Workers MUST adhere strictly to these contract signatures. Do not modify method signatures or type definitions during worker execution without master coordination.

### Data Models & Schemas (`src/types/`):
```typescript
export type NodeType =
  | 'FileNode'
  | 'ConceptNode'
  | 'ErrorNode'
  | 'GoalNode'
  | 'UserNode'
  | 'DecisionNode';

export interface BaseNode {
  id: string;
  type: NodeType;
  label: string; // max 80 chars
  content_summary: string; // max 200 chars
  created_at: string;
  updated_at: string;
}

export interface FileNode extends BaseNode {
  type: 'FileNode';
  status: 'read' | 'modified' | 'ignored';
  file_path: string;
  diff_stats?: { additions: number; deletions: number };
}

export interface ConceptNode extends BaseNode {
  type: 'ConceptNode';
  status: 'active' | 'resolved';
  category?: 'architecture' | 'dependency' | 'business_rule';
}

export interface ErrorNode extends BaseNode {
  type: 'ErrorNode';
  status: 'active' | 'resolved';
  error_message?: string;
  stack_trace_snippet?: string;
}

export interface GoalNode extends BaseNode {
  type: 'GoalNode';
  status: 'pending' | 'in_progress' | 'blocked' | 'completed';
  priority: 'low' | 'medium' | 'high';
}

export interface UserNode extends BaseNode {
  type: 'UserNode';
  status: 'prioritized' | 'archived';
  injected_prompt: string;
}

export interface DecisionNode extends BaseNode {
  type: 'DecisionNode';
  status: 'active' | 'superseded';
  decision: string;
  rationale: string;
  rejected_alternatives: string[];
}

export type AnyGraphNode =
  | FileNode
  | ConceptNode
  | ErrorNode
  | GoalNode
  | UserNode
  | DecisionNode;

export type EdgeRelation =
  | 'AFFECTED'
  | 'REQUIRES_MODIFICATION'
  | 'RESOLVED_IN'
  | 'MUST_RESPECT'
  | 'OVERRIDE_FOCUS'
  | 'BLOCKED_BY'
  | 'SUPERSEDES'
  | 'REJECTS';

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  relation: EdgeRelation;
}

export interface GitContext {
  branch: string;
  commit_sha: string;
  is_dirty: boolean;
  uncommitted_files: string[];
}

export interface HandoffSession {
  schema_version: '1.1.0';
  session_id: string;
  timestamp: string;
  workspace_path: string;
  source_agent: string;
  target_agent: string;
  git?: GitContext;
  nodes: AnyGraphNode[];
  edges: GraphEdge[];
}
```

### Service Signatures (`src/`):
```typescript
// --- Compression & LLM Providers ---
export interface CompressionInput {
  rawTranscript: string;
  workspacePath: string;
  sourceAgent: string;
  targetAgent: string;
  systemPrompt: string;
}

export interface MergeInput extends CompressionInput {
  previousSession: HandoffSession;
}

export interface LLMProvider {
  readonly providerName: string;
  readonly defaultModel: string;
  compress(input: CompressionInput, schema: z.ZodType<HandoffSession, any, any>): Promise<HandoffSession>;
  merge(input: MergeInput, schema: z.ZodType<HandoffSession, any, any>): Promise<HandoffSession>;
}

export interface CompressionExecutionMeta {
  providerUsed: string;
  usedFallback: boolean;
  fallbackReason?: string;
}

// --- Agent Adapters ---
export interface AgentSessionInfo {
  sourceAgent: string;
  rawTranscript: string;
  lastModified: number;
  metadata?: Record<string, any>;
}

export interface AgentSpawnConfig {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface AgentAdapter {
  readonly agentName: string;
  readonly displayName: string;
  detect(workspacePath: string): Promise<boolean>;
  extract(workspacePath: string): Promise<AgentSessionInfo>;
  inject(workspacePath: string, contextFilePath: string): Promise<void>;
  getSpawnConfig(workspacePath: string, contextFilePath: string, inlinePrompt?: string): AgentSpawnConfig;
}

// --- Hydration, Git & Process Supervision ---
export interface PrunedBudgetResult {
  acceptedNodes: AnyGraphNode[];
  prunedNodes: AnyGraphNode[];
  estimatedTotalTokens: number;
  isPruned: boolean;
  footnoteNotice?: string;
}

export interface HydrationResult {
  contextFilePath: string;
  markdownContent: string;
  tokenCount: number;
  prunedCount: number;
}

export interface BranchValidationResult {
  isConsistent: boolean;
  hasBranchChanged: boolean;
  hasCommitChanged: boolean;
  currentBranch: string;
  previousBranch?: string;
  currentCommit: string;
  previousCommit?: string;
  warningMessage?: string;
  isDirty: boolean;
}

export interface SupervisionOptions {
  childProcess: ChildProcess;
  workspacePath: string;
  session: HandoffSession;
  contextFileName?: string;
  onSessionExit?: (code: number | null, signal: NodeJS.Signals | null) => Promise<void> | void;
  exitOnSignal?: boolean;
}

// --- Core Orchestrator Facade ---
export interface HandoffOptions {
  workspacePath: string;
  targetAgent: string;
  sourceAgent?: string;
  userPrompt?: string;
  strictGit?: boolean;
  onChildExit?: (code: number | null, signal: NodeJS.Signals | null) => Promise<void> | void;
}

export interface PreparedHandoff {
  workspacePath: string;
  sourceAgent: string;
  targetAgent: string;
  session: HandoffSession;
  branchValidation: BranchValidationResult;
  compressionMeta: CompressionExecutionMeta | null;
}

export interface HandoffExecutionResult {
  session: HandoffSession;
  branchValidation: BranchValidationResult;
  hydration: HydrationResult;
  compressionMeta?: CompressionExecutionMeta | null;
  childProcess?: ChildProcess;
  supervisorPromise?: Promise<number>;
}

export interface IHandoffEngine {
  prepareHandoff(options: HandoffOptions): Promise<PreparedHandoff>;
  commitAndHydrate(
    prepared: PreparedHandoff,
    curatedNodes?: AnyGraphNode[]
  ): Promise<{ session: HandoffSession; hydration: HydrationResult }>;
  launchAgent(
    prepared: PreparedHandoff,
    session: HandoffSession,
    hydration: HydrationResult,
    options?: {
      userPrompt?: string;
      onChildExit?: (code: number | null, signal: NodeJS.Signals | null) => Promise<void> | void;
    }
  ): { childProcess: ChildProcess; supervisorPromise: Promise<number> };
  executeHandoff(options: HandoffOptions, spawnProcess?: boolean): Promise<HandoffExecutionResult>;
  getLatestGraph(workspacePath: string): Promise<HandoffSession | null>;
  validateBranch(workspacePath: string): Promise<BranchValidationResult>;
  cleanTransient(workspacePath: string): Promise<void>;
  clearSession(workspacePath: string): Promise<void>;
}
```

---

## 3. Component Breakdown & Target Files

| Component | Target File(s) | Assigned Stage | Dependencies |
| :--- | :--- | :--- | :--- |
| **Data Models & Zod Schemas** | `src/types/nodes.ts`, `src/types/edges.ts`, `src/types/session.ts`, `src/types/index.ts` | Stage 0 (Foundation) | `zod` |
| **Security & Credential Vault** | `src/security/crypto.ts`, `src/security/credentials.provider.ts` | Stage 0 / Stage 2 | `node:crypto`, `node:fs`, `node:os` |
| **Git Integrity & Supervision** | `src/core/git.ts`, `src/core/execution/supervisor.ts` | Stage 0 (Foundation) | `src/types/session.ts`, `node:child_process` |
| **Token Budget Manager** | `src/core/hydration/budget.ts` | Stage 0 (Foundation) | `src/types/nodes.ts` |
| **LLM Provider Abstraction & Concrete Providers** | `src/core/compression/provider.interface.ts`, `src/core/compression/provider.factory.ts`, `src/core/compression/schema-prompt.ts`, `src/core/compression/providers/{gemini,anthropic,ollama}.provider.ts`, `src/core/compression/providers/index.ts` | Stage 1 | `src/types/session.ts`, `@google/generative-ai`, `@anthropic-ai/sdk` |
| **Semantic Compression, Merge & Fallback** | `src/core/compression/compression.engine.ts`, `src/core/compression/merge.engine.ts`, `src/core/compression/fallback.heuristic.ts`, `src/core/storage/session.store.ts` | Stage 2 | Stage 1, `src/core/git.ts`, `src/security/credentials.provider.ts` |
| **Agent Adapters Layer** | `src/adapters/adapter.interface.ts`, `src/adapters/base.adapter.ts`, `src/adapters/adapter.factory.ts`, `src/adapters/{claude,agy,generic}.adapter.ts`, `src/adapters/index.ts` | Stage 3 | `node:fs`, `node:path`, `node:os` |
| **Hydration & Core Engine Facade** | `src/core/hydration/hydration.engine.ts`, `src/core/engine.ts` | Stage 4 | Stages 0–3 (`AdapterFactory`, `GitService`, `SemanticCompressionEngine`, `SessionStore`, `TokenBudgetManager`, `ProcessSupervisor`) |
| **CLI, Interactive TUI & MCP Server** | `src/cli/ui.ts`, `src/cli/index.ts`, `src/mcp/server.ts`, `src/bin/handoff.ts`, `src/index.ts` | Stage 5 | `src/core/engine.ts`, `src/adapters/adapter.factory.ts`, `src/security/credentials.provider.ts`, `@clack/prompts`, `commander`, `@modelcontextprotocol/sdk` |
| **Unit, Regression & E2E Tests** | `tests/{crypto,credentials,git,budget,providers,compression,merge,storage,adapters,hydration,engine,supervisor,cli,mcp,e2e}.test.ts` | Stage 6 (TDD Gates) | All components (`vitest`) |

---

## 4. Constitutional & TDD Verification Gates (Artigo VII)

Conforme o **Artigo VII** da Constituição e os critérios `AC-1` a `AC-8` de [`SPEC-001`](../specs/001-core-handoff-bridge.md), nenhuma alteração arquitetural ou de código é aceita sem aprovação simultânea nos 3 portões abaixo:

1. **Type Safety Gate:** `npx tsc --noEmit` (`strict: true`, `module: NodeNext`) com 0 erros.
2. **TDD / Regression / E2E Gate:** `npm test` (`vitest run`) com 100% de aprovação nas 15 suítes:
   * **AC-1** (`git status --porcelain` preservando 1º caractere): `tests/git.test.ts`
   * **AC-2** (`GCH_PROVIDER` + metadados de fallback): `tests/compression.test.ts`, `tests/providers.test.ts`
   * **AC-3** (`MergeEngine` deduplicação por `file_path` e remapeamento de arestas): `tests/merge.test.ts`
   * **AC-4** (`GenericCliAdapter` sem interpolação de shell): `tests/adapters.test.ts`
   * **AC-5** (`.git/info/exclude` sem duplicação): `tests/git.test.ts`, `tests/e2e.test.ts`
   * **AC-6** (`handoff clean` vs `handoff clean --all`): `tests/cli.test.ts`, `tests/e2e.test.ts`, `tests/storage.test.ts`
   * **AC-7** (`ProcessSupervisor` idempotência + limpeza atômica em `exit`/`error`/`SIGINT`): `tests/supervisor.test.ts`
   * **AC-8** (`tsc --noEmit` + `vitest run` + `tsup` build + MCP + Hydration/Budget): `tests/hydration.test.ts`, `tests/budget.test.ts`, `tests/mcp.test.ts`, `tests/engine.test.ts`, `tests/crypto.test.ts`, `tests/credentials.test.ts`
3. **Bundle & Bin Gate:** `npm run build` (`tsup`) gerando `dist/index.js`, `dist/cli/index.js`, `dist/mcp/server.js`, `dist/bin/handoff.js` e arquivos `.d.ts` compatíveis com Node 22 ESM.
