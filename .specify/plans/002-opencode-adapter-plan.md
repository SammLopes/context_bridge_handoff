# Technical Architecture & Interface Plan: OpenCode CLI Adapter (SPEC-002)

**Spec Reference:** [`SPEC-002`](../specs/002-opencode-adapter.md)  
**Constitutional Alignment:** Artigos I, II, III, VI e VII — SDD & TDD Compliance  
**Version:** 1.1.0 | **Status:** APPROVED

---

## 1. System Architecture & Module Boundaries

O **`OpenCodeAdapter`** estende `BaseAdapter` em `src/adapters/opencode.adapter.ts` e integra-se ao `AdapterFactory` junto aos demais 4 adaptadores (`claude`, `agy`, `hermes`, `generic`).

```mermaid
graph LR
    AdapterFactory["AdapterFactory"] -->|1. autoDetect| ClaudeAdapter["ClaudeAdapter"]
    AdapterFactory -->|2. autoDetect| AgyAdapter["AgyAdapter"]
    AdapterFactory -->|3. autoDetect| OpenCodeAdapter["OpenCodeAdapter"]
    AdapterFactory -->|4. autoDetect| HermesAdapter["HermesAdapter"]
    AdapterFactory -->|5. fallback| GenericCliAdapter["GenericCliAdapter"]

    OpenCodeAdapter -->|"readOnly SQLite (?)"| OpencodeDB["~/.local/share/opencode/opencode.db"]
    OpenCodeAdapter -->|"opencode --prompt <prompt>"| OpenCodeCLI["opencode CLI"]
```

---

## 2. SQLite Schema & Extraction Pipeline (`node:sqlite`)

- **Carregamento Compatível com Bundler/Vitest:**
  ```typescript
  import { createRequire } from 'node:module';
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
  ```
- **Abertura Segura:** `new DatabaseSync(dbPath, { readOnly: true })` com `db?.close()` garantido em bloco `finally` e zero interpolação de strings em SQL (`?` placeholders).
- **Tabelas Reais (`opencode.db`):**
  1. `session(id TEXT, directory TEXT, title TEXT, time_created INTEGER, time_updated INTEGER)`
  2. `message(id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)` — `JSON.parse(data)` contém `{ role: 'user' | 'assistant' }`.
  3. `part(id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)` — `JSON.parse(data)` contém `{ type: 'text', text: string }` ou `{ type: 'tool', tool: string }`.
- **Reconstrução Cronológica e Janela:**
  1. Seleciona a sessão mais recente do workspace (`WHERE directory IN (?, ?) ORDER BY time_updated DESC LIMIT 1`).
  2. Mapeia `message.id -> 'USER' | 'ASSISTANT'` (`WHERE session_id = ? ORDER BY time_created ASC`).
  3. Percorre `part` (`WHERE session_id = ? ORDER BY time_created ASC`), emitindo `[USER]: <text>`, `[ASSISTANT]: <text>` e `[TOOL]: <tool>`, limitando a cauda em `MAX_TRANSCRIPT_CHARS` (`32.000` chars).

---

## 3. Spawn Contract

```typescript
getSpawnConfig(_workspacePath: string, contextFilePath: string, inlinePrompt?: string): AgentSpawnConfig {
  const prompt = this.buildShortSpawnPrompt(contextFilePath, inlinePrompt);
  return {
    command: 'opencode',
    args: ['--prompt', prompt],
    env: { HANDOFF_CONTEXT_FILE: contextFilePath },
  };
}
```

---

## 4. Target Files & Verification Gate

| Component | Target File | Verification |
| :--- | :--- | :--- |
| **OpenCodeAdapter** | `src/adapters/opencode.adapter.ts` | `npx tsc --noEmit` & `vitest run` |
| **Exports & Factory** | `src/adapters/index.ts`, `src/adapters/adapter.factory.ts` | All 5 adapters exported & ordered |
| **SQLite TDD Suite** | `tests/opencode.adapter.test.ts` | Real temporary `opencode.db` via `node:sqlite` |
| **Documentation** | `README.md` | Adapter matrix (`claude`, `agy`, `opencode`, `hermes`, `generic`) |
