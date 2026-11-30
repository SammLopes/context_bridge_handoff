# Context Handoff Bridge (GCH)

> **Infraestrutura determinística para transferência semântica de contexto entre agentes autônomos de linha de comando (CLI)**.

> 🤖 **Agentes de IA:** para instalar e configurar o projeto, sigam o [`AGENTS.md`](AGENTS.md).

Elimine a fragmentação cognitiva, o desperdício de tokens e o atrito na alternância entre **Claude Code (`claude`)**, **Antigravity CLI (`agy`)**, **OpenCode CLI (`opencode`)**, **Hermes CLI (`hermes`)** e ferramentas via **Generic CLI (`generic`)** ou servidor **MCP (`stdio`)**.

---

## 🎯 Por que o GCH?

Ao alternar entre agentes de IA no terminal (ex: sair do Claude Code e ir para o Agy CLI), o desenvolvedor normalmente enfrenta dois extremos prejudiciais:
1. **Perda de Contexto:** O novo agente inicia do zero ("amnésia"), exigindo que o humano repita objetivos, erros e decisões já tomadas.
2. **Dump de Logs Crus:** Colar históricos conversacionais inteiros satura a janela de contexto com ruído, alucinações e estoura limites de tokens.

O **Context Handoff Bridge** resolve esse dilema transformando transcrições recentes em um **Grafo de Conhecimento Semântico Transitivo** (`HandoffSession` v1.1.0, validado via Zod), composto por **6 tipos de nós canônicos** (`FileNode`, `ConceptNode`, `ErrorNode`, `GoalNode`, `UserNode`, `DecisionNode`) e **8 relações causais tipadas** (`AFFECTED`, `REQUIRES_MODIFICATION`, `RESOLVED_IN`, `MUST_RESPECT`, `OVERRIDE_FOCUS`, `BLOCKED_BY`, `SUPERSEDES`, `REJECTS`). O agente seguinte é hidratado com o arquivo determinístico `.handoff_context.md`, respeitando o teto estrito de **45.000 tokens** (~180.000 caracteres).

---

## 🏗️ Arquitetura do Pipeline (As 4 Etapas)

```mermaid
flowchart LR
    A["1. Extração\n(Adapters Claude / Agy / Generic)"] --> B["2. Síntese & Merge\n(LLM Providers / GitHeuristicFallback)"]
    B --> C["3. Filtro Direcional & Drift\n(TUI Curadoria / Servidor MCP)"]
    C --> D["4. Hidratação & Supervisão\n(45k Token Budget + POSIX)"]
```

1. **Extração:** Autodetecta (ou usa `--source`) o agente de origem e lê a transcrição recente em janela controlada (`<= 32.000` caracteres).
2. **Síntese Semântica & Reconciliação:** O `SemanticCompressionEngine` aciona o provedor LLM ativo (`GeminiProvider`, `AnthropicProvider` ou `OllamaProvider`) com timeout de 60s (`GCH_TIMEOUT_MS`), que cancela a requisição, para extrair o grafo e reconciliá-lo com `.handoff/sessions/latest.json` via `MergeEngine` (avançando metas/erros, purgando `UserNode`s antigos, deduplicando `FileNode`s por `file_path` e limpando arestas órfãs). Na falta de conectividade, chave ou timeout, o `GitHeuristicFallback` assume automaticamente: monta um grafo mínimo por regras (a última mensagem do usuário como meta, arquivos de `git status --porcelain` e os citados na conversa, até 5 erros com o local citado, commits recentes) e grava o trecho literal e limpo da conversa em `transcript_tail`, renderizado por último no `.handoff_context.md` (saídas longas encurtadas, blocos repetidos uma vez, corte pelo começo se o orçamento apertar).
3. **Filtro Direcional & Guardrails Git:** Na TUI (`InteractiveTUI`), o operador define a diretiva (`UserNode`), recebe alerta interativo se houver *branch drift* (ou bloqueio imediato sob `--strict-git` / `GCH_STRICT_GIT=true`) e realiza a curadoria visual dos nós mantendo o **Tier 1** (`UserNode` e `DecisionNode` ativos) blindado. Agentes autônomos também podem orquestrar transições via servidor **MCP**.
4. **Hidratação & Supervisão:** Isola `.handoff_context.md` e `.handoff/` em `.git/info/exclude`, persiste `latest.json` atomicamente, compila `.handoff_context.md` nos 4 Tiers (`TokenBudgetManager`, máx. 45.000 tokens) com seção `Relações Causais (Arestas)`, injeta o comando inicial (`<= 150` chars) no processo filho e supervisiona `exit`/`close`/`SIGINT`/`SIGTERM` via `ProcessSupervisor` garantindo expurgo imediato de `.handoff_context.md`.

---

## 🤖 Adaptadores Suportados (`src/adapters/`)

O `AdapterFactory` da versão **1.1.0** implementa nativamente todos os **5 adaptadores** com autodetecção determinística na ordem `claude` ➔ `agy` ➔ `opencode` ➔ `hermes` ➔ `generic`:

| Identificador | Classe / Nome | Status | Detecção & Extração | Inicialização (`spawn`) |
| :--- | :--- | :--- | :--- | :--- |
| **`claude`** | `ClaudeAdapter` (`Claude Code (CLI)`) | **Implementado** | Detecta `.claude` no workspace ou projeto sanitizado em `~/.claude/projects`; lê cauda (até `256 KB`) de `.jsonl` com janela máxima de `32.000` chars. | Modo interativo `claude "<prompt>"` com prompt curto (`<= 150` chars) apontando para `.handoff_context.md`. |
| **`agy`** | `AgyAdapter` (`Antigravity CLI (Agy)`) | **Implementado** | Detecta `.gemini` no workspace ou referência explícita ao `workspacePath` em `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl` (evitando falsos-positivos globais); janela `<= 32.000` chars. | Modo interativo `agy -i "<prompt>"` com prompt curto (`<= 150` chars) e `HANDOFF_CONTEXT_FILE` apontando para `.handoff_context.md`. |
| **`opencode`** | `OpenCodeAdapter` (`OpenCode CLI`) | **Implementado** | Consulta `~/.local/share/opencode/opencode.db` via `node:sqlite` (`readOnly: true`, SQL parametrizado `?`) nas tabelas `session`, `message` e `part`; reconstrói turnos `[USER]`, `[ASSISTANT]` e `[TOOL]` com janela `<= 32.000` chars. | Modo interativo `opencode --prompt "<prompt>"` com prompt curto (`<= 150` chars) e `HANDOFF_CONTEXT_FILE` apontando para `.handoff_context.md`. |
| **`hermes`** | `HermesAdapter` (`Hermes CLI`) | **Implementado** | Varre `~/.hermes/{sessions,logs}` e raiz (`.jsonl`, `.json`, `.md`, ignorando `skills/`) validando fronteira do `workspacePath`; extrai janela `<= 32.000` chars. | Modo interativo `hermes "<prompt>"` com prompt curto (`<= 150` chars) e `HANDOFF_CONTEXT_FILE` apontando para `.handoff_context.md`. |
| **`generic`** | `GenericCliAdapter` (`Generic CLI (generic)`) | **Implementado** | Fallback universal (`detect` retorna `true`), sintetizando sessão descritiva do workspace para complemento pelo Git/LLM. | `sh -c 'printf "%s\n" "$1"' -- <promptArg>` (zero interpolação de string, imune a *command injection*) ou binário customizado com placeholders `{prompt}` / `{contextFile}`. |

---

## 🚀 Instalação e Uso

### Instalação Global
```bash
git clone https://github.com/SammLopes/context_bridge_handoff.git
cd context_bridge_handoff
npm run setup
```
O `npm run setup` roda `npm ci`, `npm run build`, `npm link` e `handoff doctor`. Para diagnosticar a instalação depois, use `handoff doctor` (ou `handoff doctor --json`); ele sai com código 1 se faltar algo obrigatório (Node 22+, git).

### Comandos e Flags da CLI (`handoff` v1.1.0)

#### 1. Transferência Interativa de Contexto (TUI)
```bash
handoff [targetAgent] [opções]
```
Exemplos:
```bash
handoff
handoff agy --source claude -w /caminho/do/projeto
```
**Fluxo Interativo Completo na TUI (`HandoffCLI` + `InteractiveTUI`):**
1. **Seleção e Diretiva:** Se `targetAgent` ou `--prompt` forem omitidos, solicita o agente alvo (`claude`, `agy`, `generic`) e uma diretiva opcional do operador (`UserNode`, até 300 chars).
2. **Checagem de Branch Drift (`warnBranchDrift`):** Compara a branch atual do repositório com a registrada em `.handoff/sessions/latest.json`. Em caso de divergência sem `--strict-git`, exibe aviso amarelo pedindo confirmação explícita antes de prosseguir.
3. **Curadoria Visual do Grafo (`curateNodes`):** Apresenta um `multiselect` interativo com os nós sintetizados/reconciliados para remoção de ruído. Nós **Tier 1** (`UserNode` e `DecisionNode` com `status: active`) permanecem **blindados** contra remoção e arestas órfãs são descartadas automaticamente.
4. **Hidratação e Resumo Pré-Spawn (`renderSuccess`):** Registra `.handoff_context.md` e `.handoff/` em `.git/info/exclude`, salva `latest.json` atomicamente, gera `.handoff_context.md` e exibe o painel com `session_id`, contagem de nós/podas, arestas, tokens estimados (de 45.000) e o motor utilizado (`gemini`, `anthropic`, `ollama` ou `GitHeuristicFallback` + motivo) **antes** de entregar o terminal ao agente alvo.
5. **Supervisão e Loop Reverso Real (`A ➔ B ➔ A`):** O `ProcessSupervisor` monitora o processo filho (repassando `SIGTERM` em `SIGINT`/`SIGTERM` e removendo `.handoff_context.md` ao encerrar). Quando o agente alvo encerra com código `0`, a TUI pergunta (`promptLoopReturn`) se você deseja capturar o novo progresso e retornar ao agente originador (`B ➔ A`), reiniciando o ciclo automaticamente.

#### 2. Transição Direta (Headless / Não-interativa)
Ideal para scripts, automação e pipelines de CI/CD. Pula a TUI de curadoria e assume `generic` se `[targetAgent]` for omitido:
```bash
handoff agy --yes --source claude --prompt "Foque na escrita dos testes unitários"
handoff claude --non-interactive --strict-git -w /caminho/do/repo
```

**Opções do comando principal (`handoff [targetAgent]`):**
* `-w, --workspace <path>`: Caminho do workspace alvo (padrão: diretório atual).
* `-s, --source <agent>`: Força o agente de origem (`claude`, `agy`, `opencode`, `hermes`, `generic`). Se omitido, autodetecta na ordem `claude` ➔ `agy` ➔ `opencode` ➔ `hermes` ➔ `generic`.
* `-p, --prompt <directive>`: Diretiva imperativa do operador injetada como `UserNode`.
* `-y, --yes`: Executa em modo não-interativo (headless) sem prompts na TUI.
* `--non-interactive`: Alias explícito para `--yes` (modo headless).
* `--strict-git`: Bloqueia a transição com erro `[Strict Git]` se houver divergência de branch (*branch drift*) em relação ao snapshot anterior.

#### 3. Inspecionar Último Estado (`handoff status`)
```bash
handoff status
handoff status -w /caminho/do/repo
```
Exibe `session_id`, transição `source_agent ➔ target_agent`, `timestamp`, snapshot Git (`branch`, `commit_sha` e status `consistente` ou `DRIFT (atual: <branch>)`), contagem total de nós por tipo, total de arestas e avisos de inconsistência.

#### 4. Gerenciamento Seguro de Credenciais (`handoff config`)
As chaves são armazenadas localmente em `~/.config/gch/credentials.enc` cifradas com **AES-256-GCM** e chave derivada via **PBKDF2** (SHA-256, 100.000 iterações) com entropia nativa da máquina + salt em `~/.config/gch/.entropy` (`0600`):
```bash
handoff config set gemini "sua-chave-api"
handoff config set anthropic "sua-chave-api"
handoff config get gemini
handoff config list
```
* `set <provider> <key>`: Salva a chave cifrada para `gemini` ou `anthropic`.
* `get <provider>`: Informa se existe chave ativa (via variável de ambiente ou cofre local) sem expor o valor.
* `list`: Lista o status de `gemini`, `anthropic`, `ollama` (incluindo `OLLAMA_HOST`) e eventual `GCH_PROVIDER` ativo.

#### 5. Limpeza de Artefatos (`handoff clean` vs `handoff clean --all`)
```bash
handoff clean
handoff clean --all -w /caminho/do/repo
```
* `handoff clean`: Remove **apenas** o artefato efêmero `.handoff_context.md`, **preservando** o snapshot histórico `.handoff/sessions/latest.json` para futuros merges.
* `handoff clean --all`: Remove **ambos** `.handoff_context.md` e o histórico persistido `.handoff/sessions/latest.json`.

---

## ⚙️ Variáveis de Ambiente

| Variável | Valores / Padrão | Comportamento |
| :--- | :--- | :--- |
| **`GCH_PROVIDER`** | `gemini` \| `anthropic` \| `ollama` *(opcional)* | Força o provedor LLM na síntese/merge. Se indisponível ou sem chave válida, aciona `GitHeuristicFallback` com `fallbackReason`. Sem `GCH_PROVIDER`, a descoberta automática segue `gemini` ➔ `anthropic` ➔ `ollama`. |
| **`GCH_STRICT_GIT`** | `true` \| `false` *(padrão: `false`)* | Quando `'true'`, aplica o mesmo bloqueio estrito de `--strict-git`, abortando com `[Strict Git]` em caso de *branch drift* (tanto na CLI quanto via MCP/SDK). |
| **`GCH_TIMEOUT_MS`** | Inteiro em ms *(padrão: `60000`)* | Tempo limite da chamada ao provedor LLM. Ao estourar, a requisição é cancelada e o `GitHeuristicFallback` assume com `fallbackReason` de timeout. |
| **`OLLAMA_HOST`** | URL *(padrão: `http://127.0.0.1:11434`)* | Endpoint HTTP usado pelo `OllamaProvider` (`POST /api/chat`, modelo padrão `qwen2.5-coder:7b`). |
| **`GEMINI_API_KEY`** | Chave da API Google AI *(opcional)* | Credencial do `GeminiProvider` (modelo `gemini-3.8-flash`). Tem precedência sobre o cofre cifrado `~/.config/gch/credentials.enc`. |
| **`ANTHROPIC_API_KEY`** | Chave da API Anthropic *(opcional)* | Credencial do `AnthropicProvider` (modelo `claude-haiku-5-5`, Tool Use `emit_handoff_session`). Tem precedência sobre `~/.config/gch/credentials.enc`. |

> **Nota de Execução:** Durante o `spawn` do processo filho, o `HandoffEngine` injeta automaticamente a variável `HANDOFF_CONTEXT_FILE` apontando para o caminho absoluto de `.handoff_context.md`.

---

## 🔌 Integração como Servidor MCP (Model Context Protocol)

O GCH opera como um servidor MCP sobre transporte `stdio`, permitindo que agentes com suporte a MCP convoquem transições contextuais autonomamente (preparando `.handoff_context.md` sem disparar `spawn`).

Para iniciar o servidor MCP:
```bash
handoff mcp
```

### Configuração no Claude Desktop / Antigravity (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "context-handoff": {
      "command": "handoff",
      "args": ["mcp"]
    }
  }
}
```

### Ferramentas MCP Expostas:
* `get_latest_handoff`: Retorna o `HandoffSession` JSON consolidado mais recente para o `workspacePath` informado.
* `request_handoff`: Executa extração, síntese/merge e hidratação de `.handoff_context.md` (aceita `workspacePath`, `targetAgent`, `sourceAgent?`, `userPrompt?`), retornando `sessionId`, `contextFilePath`, `tokenCount`, `prunedCount`, `providerUsed`, `usedFallback` e `fallbackReason`.
* `check_setup`: Diagnóstico só de leitura, igual ao `handoff doctor` (aceita `workspacePath`): Node, git, binários dos agentes, chaves configuradas (sem o valor) e Ollama de fato no ar.
* `list_supported_agents`: Lista os adaptadores registrados no `AdapterFactory` (`claude`, `agy`, `opencode`, `hermes`, `generic`).

---

## 📜 Governança e Constituição Spec Kit

O projeto é estritamente regido pelos **7 Artigos Invariantes da Constituição**:
* **Artigo I:** Grafo Semântico Transitivo & Redução de Entropia (ADR 001).
* **Artigo II:** Orçamento Fixo de Contexto (45.000 tokens) e Podamento em 4 Tiers (ADR 002).
* **Artigo III:** Paridade Dual-Interface (TUI + Servidor MCP).
* **Artigo IV:** Multi-Provider LLM Agnóstico (Gemini, Claude, Ollama) com Structured Outputs.
* **Artigo V:** Integridade de Repositório & Anti-Drift Git.
* **Artigo VI:** Segurança Zero-Leak, Cifra AES-256-GCM e Supervisão de Processos.
* **Artigo VII:** Test-Driven Development (TDD) e Spec-Driven Development (SDD).

Consulte os documentos completos em [`.specify/memory/constitution.md`](.specify/memory/constitution.md), [`.specify/specs/001-core-handoff-bridge.md`](.specify/specs/001-core-handoff-bridge.md) e [`.specify/plans/001-core-handoff-bridge-plan.md`](.specify/plans/001-core-handoff-bridge-plan.md).

---

## 🧪 Testes Automatizados & Build

O projeto adota TypeScript estrito (`strict: true`), build ESM via `tsup` e suítes Vitest cobrindo todas as camadas:
```bash
npx tsc --noEmit
npm test
npm run build
```

---

**Licença:** MIT | **Versão:** 1.1.0
