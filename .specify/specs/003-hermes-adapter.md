# Feature Specification: Hermes CLI Adapter (`HermesAdapter`)

**Feature ID:** `SPEC-003`  
**Status:** `APPROVED`  
**Target Scope:** `CLI / MCP Server / Adapters Layer`  
**Constitutional Alignment:** Artigos I, II, III, VI, VII da [Constitution](../memory/constitution.md)

---

## 1. Summary & User Story
> As a **software engineer orchestrating multiple CLI AI agents (Claude Code, Antigravity CLI, Hermes CLI, Generic CLI)**,  
> I want to **detect active Hermes CLI sessions per workspace, extract bounded conversational transcripts, and safely spawn Hermes CLI with `.handoff_context.md`**,  
> So that **Hermes CLI participates natively in bidirectional GCH context handoffs without false-positive detection, token bloat, or shell injection**.

---

## 2. Functional Requirements
- **FR-1 (Adapter Identity & Injectable Base Directory):** `HermesAdapter` estende `BaseAdapter` com `agentName = 'hermes'` e `displayName = 'Hermes CLI'`, aceitando `baseDir?: string` injetável no construtor com padrão `path.join(os.homedir(), '.hermes')`.
- **FR-2 (Deterministic Workspace Detection):** `detect(workspacePath)` varre apenas arquivos de sessão/log (`.json`, `.jsonl`, `.md`) localizados em `<baseDir>/sessions/` (incluindo subdiretórios imediatos), `<baseDir>/logs/` (incluindo subdiretórios imediatos) e arquivos diretos na raiz de `<baseDir>`, ignorando diretórios não relacionados (como `skills/`). A detecção exige referência explícita ao `workspacePath` normalizado (`path.resolve`, além de `realpath` quando aplicável) com validação de fronteira de caminho para evitar colisões de prefixo (ex: `/tmp/ws-1` vs `/tmp/ws-10`), lendo apenas cabeça/cauda limitadas (`64 KB`).
- **FR-3 (Bounded Transcript Extraction):** `extract(workspacePath)` seleciona a sessão/log mais recente correspondente ao `workspacePath` (ou fallback para a sessão mais recente se nenhuma referência explícita existir, e fallback descritivo caso não haja logs), lê via `readFileTail(filePath, 256 * 1024)` para suportar arquivos grandes sem exaustão de memória, extrai conteúdo estruturado de `.jsonl`, `.json` e `.md`, e respeita estritamente o limite `MAX_TRANSCRIPT_CHARS` (`32.000` caracteres).
- **FR-4 (Safe Interactive Spawn & Context Env):** `getSpawnConfig(workspacePath, contextFilePath, inlinePrompt?)` retorna `{ command: 'hermes', args: [prompt], env: { HANDOFF_CONTEXT_FILE: contextFilePath } }`, utilizando `this.buildShortSpawnPrompt(contextFilePath, inlinePrompt)` com teto estrito de `150` caracteres (Artigo II) e zero interpolação de shell (Artigo VI).
- **FR-5 (Factory Registration & Public Export):** Exportar `HermesAdapter` em `src/adapters/index.ts`, registrá-lo em `AdapterFactory.registerDefaults()` e incluí-lo em `AdapterFactory.autoDetectSource()` antes do fallback `generic`.

---

## 3. Acceptance Criteria (Verifiable)
- [ ] **AC-1:** Given `<baseDir>/sessions/` or `<baseDir>/logs/` or `<baseDir>` root containing a `.jsonl`, `.json`, or `.md` referencing normalized `workspacePath`, when `detect(workspacePath)` runs, then it returns `true`.
- [ ] **AC-2:** Given `<baseDir>` containing only `skills/*/SKILL.md` or sessions referencing a different workspace or prefix-colliding path, when `detect(workspacePath)` runs, then it returns `false`.
- [ ] **AC-3:** Given a Hermes session/log exceeding `300 KB`, when `extract(workspacePath)` runs, then `readFileTail` is used and `rawTranscript.length <= MAX_TRANSCRIPT_CHARS` (`32.000`), preserving the newest tail entries.
- [ ] **AC-4:** Given arbitrary or oversized (`> 150` chars) `inlinePrompt` including shell metacharacters (`"; rm -rf / # $(whoami)`), when `getSpawnConfig()` runs, then `command === 'hermes'`, `args.length === 1`, `args[0].length <= 150`, `args[0]` contains `.handoff_context.md`, zero shell interpolation occurs, and `env` equals `{ HANDOFF_CONTEXT_FILE: contextFilePath }`.
- [ ] **AC-5:** Given `AdapterFactory`, `listAdapters()` includes `'hermes'`, `getAdapter('hermes')` resolves `HermesAdapter`, and `autoDetectSource(workspacePath)` selects `'hermes'` before `'generic'` when a Hermes session matches.
- [ ] **AC-6:** `npx tsc --noEmit`, `npm test`, and `npm run build` pass with zero errors.

---

## 4. Non-Goals & Out of Scope
- Instalação automática do binário `hermes` ou criação/alteração de arquivos em `~/.hermes` durante detecção ou testes.
- Parsing recursivo profundo de diretórios de configuração/skills (`~/.hermes/skills/`).
- Alteração de contratos compartilhados de `AgentAdapter`, `HandoffEngine`, `HandoffCLI` ou `HandoffMCPServer`.

---

## 5. Security, Observability & Error Handling
- **Security:** Zero invocação de shell (`sh -c`) em `getSpawnConfig()`; argumento único passado diretamente ao binário `'hermes'`; `HANDOFF_CONTEXT_FILE` exposto via `env`; leitura somente-leitura com janelas limitadas (`64 KB` para detecção, `256 KB` para extração).
- **Observability:** `extract()` retorna `sourceAgent: 'hermes'`, `lastModified` e fallback descritivo com timestamp e `workspacePath` quando não há logs válidos.
- **Error Handling:** Arquivos ilegíveis, JSON malformado ou diretórios ausentes são tratados de forma resiliente sem lançar exceções não capturadas em `detect()` ou `extract()`.
