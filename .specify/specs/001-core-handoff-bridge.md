# Feature Specification: Context Handoff Bridge (GCH) Core v1.1

**Feature ID:** `SPEC-001`  
**Status:** `APPROVED`  
**Target Scope:** `CLI / MCP Server / Library`  
**Constitutional Alignment:** Artigos I–VII da [Constitution](../memory/constitution.md)

---

## 1. Summary & User Story
> As a **software engineer orchestrating multiple CLI AI agents (Claude Code, Antigravity CLI, Generic CLI)**,  
> I want to **distill, reconcile, curate, and transfer a typed semantic knowledge graph between agents without raw log dumps, branch drift, or secret leakage**,  
> So that **each receiving agent immediately resumes work with full architectural continuity within a deterministic 45,000-token budget**.

---

## 2. Functional Requirements
- **FR-1 (Semantic Knowledge Graph — Artigo I):** Toda transição produz um `HandoffSession` v1.1.0 validado via Zod contendo nós canônicos (`FileNode`, `ConceptNode`, `ErrorNode`, `GoalNode`, `UserNode`, `DecisionNode`) e arestas causais tipadas (`EdgeRelation`).
- **FR-2 (Polymorphic LLM Providers & Structured Outputs — Artigo IV):** Suporte a `GeminiProvider` (Gemini 2.0 Flash), `AnthropicProvider` (Claude 3.5 Haiku com Tool Use `emit_handoff_session`) e `OllamaProvider` (respeitando `OLLAMA_HOST`), selecionáveis explicitamente via `GCH_PROVIDER` ou descoberta automática de credenciais, com contrato JSON explícito e sanitização defensiva.
- **FR-3 (Deterministic Offline Fallback & Reconciliation — Artigo I):** Em caso de timeout (8s), erro de rede ou ausência de credenciais, o `GitHeuristicFallback` sintetiza o grafo a partir do `git status --porcelain` e últimos commits, respeitando os limites `label <= 80` e `content_summary <= 200`. O `MergeEngine` reconcilia status de `GoalNode`/`ErrorNode`, purga `UserNode`s antigos, deduplica `FileNode`s por `file_path` com remapeamento de arestas e remove arestas órfãs.
- **FR-4 (45k Token Budget & Causal Hydration — Artigo II):** O `HydrationEngine` aplica poda determinística em 4 Tiers (`TokenBudgetManager`), renderiza seções tipadas e `Relações Causais (Arestas)` em `.handoff_context.md`, exibe o aviso dinâmico de poda quando aplicável e injeta instruções CLI curtas (`<= 150` chars).
- **FR-5 (Git Integrity & Artifact Isolation — Artigo V):** O `GitService` captura `branch`, `commit_sha` e `uncommitted_files` sem corromper o formato porcelain, detecta *branch drift*, bloqueia sob `--strict-git` ou `GCH_STRICT_GIT=true`, e exclui `.handoff_context.md` e `.handoff/` via `.git/info/exclude`.
- **FR-6 (Smart Agent Adapters & Interactive Spawn — Artigo II & III):** Adaptadores `claude`, `agy` e `generic` realizam detecção precisa por workspace, extração com janela controlada (`<= 32.000` chars) e inicialização segura (sem *command injection* no `GenericCliAdapter`) em modo interativo para `claude` e `agy`.
- **FR-7 (Dual-Interface TUI + MCP & Reverse Loop — Artigo III & VI):**
  - TUI (`@clack/prompts`): seleção de agente, diretiva (`UserNode`), aviso interativo de *branch drift*, curadoria multiselect de nós (protegendo Tier 1), exibição de resumo antes do spawn e ciclo reverso real (`A ➔ B ➔ A`).
  - CLI headless: suporte a `--yes`/`--non-interactive`, `status`, `config set|get|list`, `mcp` e `clean [--all]` (padrão remove apenas `.handoff_context.md`; `--all` remove também `.handoff/sessions/latest.json`).
  - Servidor MCP (`stdio`): expõe `get_latest_handoff`, `request_handoff` e `list_supported_agents`.
- **FR-8 (Zero-Leak Security & Process Supervision — Artigo VI):** Credenciais cifradas em AES-256-GCM (PBKDF2 SHA-256, 100.000 iterações) em `~/.config/gch/credentials.enc`; persistência atômica de `latest.json`; `ProcessSupervisor` idempotente encaminhando `SIGINT`/`SIGTERM` ao processo filho e garantindo remoção imediata de `.handoff_context.md`.

---

## 3. Acceptance Criteria (Verifiable)
- [x] **AC-1:** Given a modified tracked file (` M src/file.ts`), when `GitService.getContext()` runs, then `uncommitted_files` preserves the full path `src/file.ts` without slicing its first character.
- [x] **AC-2:** Given `GCH_PROVIDER=anthropic|gemini|ollama`, when `SemanticCompressionEngine.resolveActiveProvider()` runs, then the exact requested provider is resolved and fallback metadata is recorded if fallback triggers.
- [x] **AC-3:** Given two hops touching the same `file_path` with different `FileNode.id`s, when `MergeEngine.reconcileGraph()` runs, then nodes are deduplicated to a single `FileNode` and edges are remapped cleanly.
- [x] **AC-4:** Given arbitrary shell metacharacters in `userPrompt`, when `GenericCliAdapter.getSpawnConfig()` runs, then no shell string interpolation occurs (`sh -c 'printf "%s\n" "$1"' -- <arg>`).
- [x] **AC-5:** Given a handoff run in a Git workspace, `.handoff_context.md` and `.handoff/` are appended to `.git/info/exclude` without duplication, keeping `git status` clean of GCH artifacts.
- [x] **AC-6:** Given `handoff clean`, only `.handoff_context.md` is deleted; given `handoff clean --all`, `.handoff/sessions/latest.json` is also deleted.
- [x] **AC-7:** Given `ProcessSupervisor.supervise()`, double finalization on `error` + `close` never invokes `onSessionExit` twice, and `.handoff_context.md` is always removed on exit/error/signal.
- [x] **AC-8:** `tsc --noEmit`, 100% of Vitest suites, and `tsup` build succeed with zero errors.

---

## 4. Non-Goals & Out of Scope
- Sincronização em nuvem ou banco de dados remoto de sessões.
- Interface gráfica Web/Desktop fora do terminal (TUI) e protocolo MCP.
- Telemetria externa ou envio de logs brutos sem consentimento explícito.

---

## 5. Security, Observability & Error Handling
- **Security:** AES-256-GCM com permissões `0600`/`0700`, zero interpolação de shell em `spawn`, remoção atômica de `.handoff_context.md`.
- **Observability:** `SemanticCompressionEngine.getLastExecutionMeta()` expõe `providerUsed`, `usedFallback` e `fallbackReason` tanto na TUI quanto no servidor MCP.
- **Error Codes / Guardrails:** Erro explícito `[Strict Git]` sob branch drift quando `--strict-git` ou `GCH_STRICT_GIT=true`; fallback automático em timeout de 8s ou falha de LLM.
