# Feature Specification: OpenCode CLI Adapter (SPEC-002)

**Feature ID:** `SPEC-002`  
**Status:** `IMPLEMENTING`  
**Target Scope:** `CLI / Adapter Layer`  
**Constitutional Alignment:** Artigo VII da Constituição — SDD & TDD Compliance

---

## 1. Summary & User Story

> As a **system architect implementing agent adapter polymorphism**,  
> I want to **integrate OpenCode CLI as a first-class adapter** with deterministic detection, transcript extraction with truncation, and safe spawn configuration,  
> So that **OpenCode CLI participates in the GCH handoff pipeline on equal footing with Claude and Antigravity adapters**.

---

## 2. Functional Requirements

- **FR-1 (Deterministic Detection — Artigo VII):** `OpenCodeAdapter.detect(workspacePath)` returns `true` iff a `~/.local/share/opencode/storage/` directory exists within the workspace, enabling reliable workspace identification without native dependencies.

- **FR-2 (Controlled Truncation — Artigo II):** `OpenCodeAdapter.extract(workspacePath)` respects `MAX_TRANSCRIPT_CHARS` (32_000) by reading the tail of `~/.local/share/opencode/log/opencode.log` and applying windowed extraction, never exceeding the token budget.

- **FR-3 (Zero Shell Injection — Artigo IV):** `OpenCodeAdapter.getSpawnConfig(workspacePath, contextFilePath, inlinePrompt)` uses command `'opencode'` with a short inline prompt (<=150 chars) passed as a positional argument, with `env { HANDOFF_CONTEXT_FILE: contextFilePath }` and zero shell interpolation.

- **FR-4 (Injectable baseDir — Artigo II):** Adapter accepts optional `baseDir?: string` parameter (default `~/.local/share/opencode`) for testability and flexible path configuration.

- **FR-5 (buildShortSpawnPrompt compliance — Artigo II):** `buildShortSpawnPrompt()` respecting strict <=150 character limit with no shell interpolation.

---

## 3. Acceptance Criteria (Verifiable)

- [ ] **AC-01:** Given a workspace with `~/.local/share/opencode/storage/`, when `OpenCodeAdapter.detect(workspacePath)` runs, then returns `true`; given workspace without, returns `false`.
- [ ] **AC-02:** Given `~/.local/share/opencode/log/opencode.log` exists with content >32_000 chars, when `OpenCodeAdapter.extract(workspacePath)` runs, then `extracted.rawTranscript.length <= MAX_TRANSCRIPT_CHARS` (32_000).
- [ ] **AC-03:** Given any `inlinePrompt`, when `OpenCodeAdapter.getSpawnConfig()` runs, then `spawnConfig.command` is `'opencode'`, `spawnConfig.args.length` is 1, `spawnConfig.args[0].length <= MAX_INLINE_PROMPT_LENGTH` (150), and `spawnConfig.env.HANDOFF_CONTEXT_FILE` equals `contextFilePath`.
- [ ] **AC-04:** `buildShortSpawnPrompt()` produces output <= 150 characters with no shell metacharacter interpolation.
- [ ] **AC-05:** Adapter is registered in `AdapterFactory` and detected via `autoDetectSource()` before fallback to `GenericCliAdapter`.

---

## 4. Non-Goals & Out of Scope

- OpenCode-specific API parsing beyond transcript log extraction.
- Native dependency installation (keeps adapter dependency-free beyond Node.js stdlib).

---

## 5. Security, Observability & Error Handling

- **Security:** Zero shell interpolation in spawn args; `HANDOFF_CONTEXT_FILE` env var contains only the context file path.
- **Observability:** Structured log extraction respects transcript limits.
- **Error Codes:** Graceful fallback when opencode data directories are absent.