# Technical Architecture & Interface Plan: Hermes CLI Adapter (`HermesAdapter`)

**Spec Reference:** [`SPEC-003`](../specs/003-hermes-adapter.md)  
**Constitutional Alignment:** Artigos I, II, III, VI e VII da [Constitution](../memory/constitution.md)  
**Author:** Adapter-Hermes  
**Version:** 1.0.0 | **Status:** APPROVED

---

## 1. System Architecture & Module Boundaries

O `HermesAdapter` integra o **Hermes CLI** (`hermes`) à camada de adaptadores do **Context Handoff Bridge (GCH)** mantendo os contratos imutáveis de `AgentAdapter` e `BaseAdapter`.

```mermaid
flowchart LR
    Engine["HandoffEngine / MCP / CLI"] --> Factory["AdapterFactory"]
    Factory --> Claude["ClaudeAdapter"]
    Factory --> Agy["AgyAdapter"]
    Factory --> Hermes["HermesAdapter (hermes)"]
    Factory --> Generic["GenericCliAdapter (fallback)"]

    Hermes --> Detect["detect(workspacePath)"]
    Hermes --> Extract["extract(workspacePath)"]
    Hermes --> Inject["inject(workspacePath, contextFilePath)"]
    Hermes --> Spawn["getSpawnConfig(workspacePath, contextFilePath, inlinePrompt)"]

    Detect --> Store["baseDir (~/.hermes): sessions/, logs/, root (.json/.jsonl/.md)"]
    Extract --> Store
```

### Estratégia de Isolamento & Segurança
- **Escopo Estrito de Varredura:** Apenas `<baseDir>/sessions/` (nível raiz + 1 subdiretório), `<baseDir>/logs/` (nível raiz + 1 subdiretório) e arquivos diretos em `<baseDir>/` com extensão `.json`, `.jsonl` ou `.md`. Pastas auxiliares como `~/.hermes/skills/` nunca são varridas.
- **Detecção Determinística por Workspace:** Normalização via `path.resolve` (e `fs.realpathSync` quando o diretório existe) com checagem de fronteira (`(?![a-zA-Z0-9._-])`) sobre cabeça (`64 KB`) e cauda (`64 KB`) dos arquivos candidatos ordenados por `mtimeMs` decrescente.
- **Extração em Janela Controlada:** Uso obrigatório de `readFileTail(filePath, 256 * 1024)` e recorte final estrito em `MAX_TRANSCRIPT_CHARS` (`32.000`).
- **Spawn Seguro:** Execução direta `command: 'hermes'`, `args: [buildShortSpawnPrompt(contextFilePath, inlinePrompt)]` (`<= 150` chars) e `env: { HANDOFF_CONTEXT_FILE: contextFilePath }` sem interpolação de shell.

---

## 2. Shared Interface Contracts (Immutable during parallel run)

> [!IMPORTANT]
> Mantém integralmente as assinaturas de `AgentAdapter`, `AgentSessionInfo` e `AgentSpawnConfig` definidas em `src/adapters/adapter.interface.ts` e `src/adapters/base.adapter.ts`.

### Data Models & Class Contract:
```typescript
export class HermesAdapter extends BaseAdapter {
  public readonly agentName = 'hermes';
  public readonly displayName = 'Hermes CLI';

  constructor(baseDir?: string);

  public detect(workspacePath: string): Promise<boolean>;
  public extract(workspacePath: string): Promise<AgentSessionInfo>;
  public getSpawnConfig(
    workspacePath: string,
    contextFilePath: string,
    inlinePrompt?: string
  ): AgentSpawnConfig;
}
```

### Auto-Detection Order in `AdapterFactory`:
1. `claude` (`ClaudeAdapter`)
2. `agy` (`AgyAdapter`)
3. `hermes` (`HermesAdapter`)
4. `generic` (`GenericCliAdapter`)

---

## 3. Component Breakdown & Target Files

| Component | Target File(s) | Assigned Stage | Dependencies |
| :--- | :--- | :--- | :--- |
| **Specification & Technical Plan** | `.specify/specs/003-hermes-adapter.md`, `.specify/plans/003-hermes-adapter-plan.md` | Stage 1 (SDD) | `.specify/memory/constitution.md` |
| **TDD Test Suite** | `tests/hermes.adapter.test.ts` | Stage 2 (TDD) | `vitest`, `node:fs`, `node:path`, `node:os` |
| **Hermes Adapter** | `src/adapters/hermes.adapter.ts` | Stage 3 (Implementation) | `BaseAdapter`, `adapter.interface.ts`, `node:fs`, `node:path`, `node:os` |
| **Barrel Export & Factory** | `src/adapters/index.ts`, `src/adapters/adapter.factory.ts` | Stage 3 (Wiring) | `HermesAdapter` |

---

## 4. Constitutional & TDD Verification Gates (Artigo VII)
1. **Type Safety Gate:** `npx tsc --noEmit` com 0 erros.
2. **TDD / Regression Gate:** `npm test` (`vitest run`) com 100% de aprovação em todas as suítes (15 existentes + `tests/hermes.adapter.test.ts`).
3. **Bundle Gate:** `npm run build` (`tsup`) gerando artefatos ESM e `.d.ts` sem erros.
