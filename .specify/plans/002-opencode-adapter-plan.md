# Technical Architecture & Interface Plan: OpenCode CLI Adapter (SPEC-002)

**Spec Reference:** [`SPEC-002`](../specs/002-opencode-adapter.md)  
**Constitutional Alignment:** Artigo VII — SDD & TDD Compliance  
**Author:** System Architect  
**Version:** 1.0.0 | **Status:** IMPLEMENTING

---

## 1. System Architecture & Module Boundaries

O **OpenCodeAdapter** segue o padrão dos demais adaptadores da camada `src/adapters/`, estendendo `BaseAdapter` e integrando-se ao `AdapterFactory` para descoberta polimórfica.

```mermaid
graph LR
    AdapterFactory["AdapterFactory"] -->|register| OpenCodeAdapter["OpenCodeAdapter"]
    AdapterFactory -->|autoDetect| ClaudeAdapter["ClaudeAdapter"]
    AdapterFactory -->|autoDetect| AgyAdapter["AgyAdapter"]
    AdapterFactory -->|fallback| GenericCliAdapter["GenericCliAdapter"]
    
    OpenCodeAdapter -->|detect| Workspace["Workspace Root"]
    OpenCodeAdapter -->|extract| OpencodeLog["~/.local/share/opencode/log/opencode.log"]
    OpenCodeAdapter -->|spawn| OpenCodeCLI["opencode CLI"]
    
    style OpenCodeAdapter fill:#e3f2fd,stroke:#1976d2,stroke-width:2px
    style AdapterFactory fill:#e8f5e9,stroke:#388e3c,stroke-width:2px
```

---

## 2. Shared Interface Contracts

### Data Models & Types (inherited from `adapter.interface.ts`)

```typescript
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
```

### OpenCodeAdapter Signatures

```typescript
// Constructor
constructor(baseDir?: string);
// baseDir default: ~/.local/share/opencode

// detect(workspacePath): Promise<boolean>
//   - true if ~/.local/share/opencode/storage/ exists inside workspacePath

// extract(workspacePath): Promise<AgentSessionInfo>
//   - Reads tail of OpencodeLog/opencode.log
//   - Respects MAX_TRANSCRIPT_CHARS (32_000)
//   - Returns session info with sourceAgent='opencode'

// getSpawnConfig(workspacePath, contextFilePath, inlinePrompt?): AgentSpawnConfig
//   - command: 'opencode'
//   - args: [buildShortSpawnPrompt(contextFilePath, inlinePrompt)]
//   - env: { HANDOFF_CONTEXT_FILE: contextFilePath }
//   - Zero shell interpolation

// buildShortSpawnPrompt(contextFilePath, inlinePrompt?): string
//   - Respects MAX_INLINE_PROMPT_LENGTH (150 chars)
//   - No shell interpolation
```

---

## 3. Component Breakdown & Target Files

| Component | Target File(s) | Assigned Stage | Dependencies |
| :--- | :--- | :--- | :--- |
| **OpenCodeAdapter** | `src/adapters/opencode.adapter.ts` | Stage 1 | `base.adapter.js`, `adapter.interface.js` |
| **Index Export** | `src/adapters/index.ts` | Stage 1 | `opencode.adapter.js` |
| **Factory Registration** | `src/adapters/adapter.factory.ts` | Stage 1 | `opencode.adapter.js` |
| **Unit Tests** | `tests/opencode.adapter.test.ts` | Stage 2 (TDD) | `vitest`, `base.adapter.js` |

---

## 4. Constitutional & TDD Verification Gates (Artigo VII)

Conformemente ao **Artigo VII** da Constituição, as portões de verificação devem ser aprovados:

1. **Type Safety Gate:** `npx tsc --noEmit` com 0 erros no novo adapter.
2. **TDD / Regression Gate:** `npm test` (`vitest run`) com aprovação nos testes do OpenCodeAdapter:
   - **AC-01** (deteccção positiva/negativa): `tests/opencode.adapter.test.ts`
   - **AC-02** (extração/truncamento): `tests/opencode.adapter.test.ts`
   - **AC-03** (getSpawnConfig <=150 chars + sem injection): `tests/opencode.adapter.test.ts`
   - **AC-04** (AdapterFactory autoDetectSource): `tests/adapters.test.ts` / `tests/opencode.adapter.test.ts`
   - **AC-05** (buildShortSpawnPrompt <=150 chars): `tests/opencode.adapter.test.ts`

3. **Bundle & Bin Gate:** `npm run build` (`tsup`) gerando tipos compatíveis.

---

## 5. Implementation Details

The adapter maintains zero native dependencies beyond `node:fs` and `node:path` (stdlib), matching the dependency profile of other adapters in the codebase. The `baseDir` parameter enables injection for testing, defaulting to `~/.local/share/opencode` for production use.