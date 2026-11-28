# Feature Specification: OpenCode CLI Adapter (`OpenCodeAdapter` — SPEC-002)

**Feature ID:** `SPEC-002`  
**Status:** `APPROVED`  
**Target Scope:** `CLI / MCP Server / Adapter Layer`  
**Constitutional Alignment:** Artigos I, II, III, VI e VII da [Constitution](../memory/constitution.md)

---

## 1. Summary & User Story

> As a **software engineer orchestrating CLI AI agents (`claude`, `agy`, `opencode`, `hermes`, `generic`)**,  
> I want to **integrate OpenCode CLI (`opencode`) as a first-class adapter backed by read-only SQLite session detection/extraction (`opencode.db`) and safe `--prompt` spawn configuration**,  
> So that **OpenCode CLI participates natively in bidirectional GCH context handoffs without SQL injection, shell injection, Vite/Vitest bundler failures, or token budget overflow**.

---

## 2. Functional Requirements

- **FR-1 (Dynamic Stdlib SQLite Import):** `OpenCodeAdapter` carrega `DatabaseSync` de `node:sqlite` via `createRequire(import.meta.url)('node:sqlite')` para compatibilidade total com Vite/Vitest e `tsup`, sem dependências externas nativas.
- **FR-2 (Read-Only Parameterized Detection):** `detect(workspacePath)` verifica `<baseDir>/opencode.db` (default `~/.local/share/opencode/opencode.db`), abre o banco com `new DatabaseSync(dbPath, { readOnly: true })` e executa query parametrizada (`SELECT id FROM session WHERE directory IN (?, ?) ORDER BY time_updated DESC LIMIT 1`) usando `[path.resolve(workspacePath), realpath]`, fechando `db?.close()` em `finally`.
- **FR-3 (Real Schema Multi-Turn Extraction & 32k Window):** `extract(workspacePath)` consulta o schema real do OpenCode:
  - `session(id TEXT, directory TEXT, title TEXT, time_created INTEGER, time_updated INTEGER)`
  - `message(id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)` (`JSON.parse(data)` com `{ role: 'user' | 'assistant' }`)
  - `part(id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)` (`JSON.parse(data)` com `{ type: 'text', text }` ou `{ type: 'tool', tool }`)
  Reconstrói cronologicamente `[USER]: <text>`, `[ASSISTANT]: <text>` e `[TOOL]: <tool>`, aplica janela máxima `MAX_TRANSCRIPT_CHARS` (`32.000` chars) e define `lastModified = session.time_updated || Date.now()`.
- **FR-4 (Safe `--prompt` Spawn & Context Env):** `getSpawnConfig(workspacePath, contextFilePath, inlinePrompt?)` retorna `{ command: 'opencode', args: ['--prompt', prompt], env: { HANDOFF_CONTEXT_FILE: contextFilePath } }`, onde `prompt` respeita `MAX_INLINE_PROMPT_LENGTH` (`<= 150` chars) via `buildShortSpawnPrompt()` sem interpolação de shell.
- **FR-5 (Factory Registration & Auto-Detection Order):** Exportado em `src/adapters/index.ts` e registrado em `AdapterFactory`, com prioridade `claude` ➔ `agy` ➔ `opencode` ➔ `hermes` ➔ `generic` em `autoDetectSource()`.

---

## 3. Acceptance Criteria (Verifiable)

- [x] **AC-01:** `detect(workspacePath)` retorna `true` quando `opencode.db` possui registro em `session` para o `workspacePath` (ou seu `realpath`), e `false` quando ausente ou de outro repositório.
- [x] **AC-02:** `extract(workspacePath)` reconstrói turnos `[USER]`, `[ASSISTANT]` e `[TOOL]` a partir de `session`, `message` e `part`, truncando estritamente em `MAX_TRANSCRIPT_CHARS` (`32.000`).
- [x] **AC-03:** `getSpawnConfig()` retorna `command: 'opencode'`, `args: ['--prompt', prompt]` com `prompt.length <= 150` e `env: { HANDOFF_CONTEXT_FILE: contextFilePath }` sem shell interpolation.
- [x] **AC-04:** Todas as consultas SQL usam placeholders `?` (`stmt.get` / `stmt.all`), `readOnly: true` e `db?.close()` em `finally`.
- [x] **AC-05:** `AdapterFactory` registra e autodetecta `opencode` antes de `hermes` e `generic`.
