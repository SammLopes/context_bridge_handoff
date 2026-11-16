# Context Handoff Bridge (GCH) Constitution

> **Visão:** O Context Handoff Bridge (GCH) é a infraestrutura determinística e aberta para transferência semântica de contexto entre agentes autônomos de linha de comando (CLI), eliminando a fragmentação cognitiva, o desperdício de tokens e o atrito na alternância de ferramentas.

---

## Artigos Invariantes de Engenharia & Governança

### Artigo I — Grafo Semântico Transitivo & Redução de Entropia (ADR 001)
1. **Proibição de Raw Logs:** É estritamente proibido o dump ingênuo de logs brutos de conversação ou saídas de terminal entre agentes. Toda transição de contexto deve ser destilada em um Grafo de Conhecimento Semântico Transitivo (`HandoffSession`).
2. **Topologia Tipada e Causal:** O grafo é composto exclusivamente por nós canônicos validados (`FileNode`, `ConceptNode`, `ErrorNode`, `GoalNode`, `UserNode`, `DecisionNode`) e arestas relacionais tipadas (`AFFECTED`, `REQUIRES_MODIFICATION`, `RESOLVED_IN`, `MUST_RESPECT`, `OVERRIDE_FOCUS`).
3. **Resiliência e Fallback Estático:** Na ausência de conectividade ou falha do motor de compressão LLM, o sistema deve executar a extração estática determinística baseada no diff de arquivos do Git e marcações estruturadas, nunca interrompendo o fluxo operacional do desenvolvedor.

### Artigo II — Orçamento Fixo de Contexto & Podamento Determinístico (ADR 002)
1. **Teto Inegociável de Injeção:** O tamanho máximo do payload contextual injetado via `.handoff_context.md` é fixado em **45.000 tokens** (~180.000 caracteres), garantindo retenção profunda de árvores complexas sem saturar a atenção do agente receptor.
2. **Hierarquia Estrita de 4 Tiers:** Caso o grafo acumulado exceda o orçamento de 45.000 tokens, o `TokenBudgetManager` aplicará corte determinístico na seguinte ordem de prioridade:
   * **Tier 1 (Incondicional / Blindado):** `UserNode` (diretivas ativas do usuário) e `DecisionNode` (decisões arquiteturais tomadas). Nunca são descartados.
   * **Tier 2 (Alta Prioridade):** `GoalNode` pendentes ou em progresso de prioridade `high`.
   * **Tier 3 (Média Prioridade):** `ErrorNode` ativos e `FileNode` que sofreram modificação real (`status: modified`).
   * **Tier 4 (Podáveis por Saturação):** `ConceptNode` meramente informativos e `FileNode` somente lidos (`status: read`).
3. **Fallback CLI Inline:** Quando o agente receptor não aceitar arquivos de contexto, a injeção via argumento de linha de comando (`--prompt`) é restrita ao teto estrito de **150 caracteres**, apontando para `.handoff_context.md`.

### Artigo III — Dual-Interface First-Class (TUI Interativa + Servidor MCP)
1. **Paridade de Recursos:** Todo recurso do Core (`HandoffEngine`) deve ser consumível tanto por operadores humanos quanto por agentes autônomos.
2. **Interface Terminal Interativa (TUI):** Desenvolvida com `@clack/prompts`, focada em velocidade, curadoria visual rápida do grafo e injeção do `UserNode` orientador. Suporta obrigatoriamente a flag `--yes` / `--non-interactive` para automação headless e pipelines de CI.
3. **Servidor MCP Padronizado:** Implementação formal da especificação Model Context Protocol (`@modelcontextprotocol/sdk`) sobre transporte `stdio`, permitindo que agentes com suporte nativo a MCP (Claude Code, Antigravity, OpenCode) convoquem transições contextuais autonomamente.

### Artigo IV — Provedores LLM Polimórficos & Zero Vendor Lock-in (Lacuna 1)
1. **Desacoplamento por Interface:** Nenhuma lógica de domínio ou orquestração deve se comunicar diretamente com APIs proprietárias de IA. Todas as interações devem transitar pela interface abstrata `LLMProvider` e serem instanciadas via `ProviderFactory`.
2. **Saída Estruturada Obrigatória (Structured Outputs):** Chamadas para LLM devem forçar contratos JSON rígidos validados via schema `zod`.
3. **Matriz de Provedores Nativos Suportados:**
   * **Google Gemini:** `GeminiProvider` via `@google/generative-ai` (Gemini 2.0 Flash) para alta velocidade (< 2s) e baixo custo.
   * **Anthropic Claude:** `AnthropicProvider` via `@anthropic-ai/sdk` (Claude 3.5 Haiku) com suporte a Tool Use / JSON Schema.
   * **Ollama Local:** `OllamaProvider` via HTTP local para fluxos 100% offline, confidenciais ou soberanos.

### Artigo V — Integridade de Repositório & Anti-Drift Git (Lacuna 3)
1. **Rastreabilidade de Estado:** Toda sessão de handoff deve capturar os metadados do Git no momento do snapshot: `branch`, `commit_sha` e `dirty_files_count`.
2. **Prevenção Ativa de Drift:** O `GitService.validateBranchConsistency()` deve validar se a branch atual do checkout coincide com a branch da sessão anterior.
3. **Guardrails de Execução:** Em caso de divergência, o sistema deve alertar o usuário visualmente na TUI ou bloquear a execução se configurado com `--strict-git`.

### Artigo VI — Segurança Zero-Leak, Criptografia Multi-Plataforma e Ciclo Contínuo (Lacunas 2 & 4)
1. **Zero Exposição de Chaves:** Credenciais de API e dados sensíveis nunca devem ser salvos em texto plano. O armazenamento local em disco deve ser cifrado com algoritmo autenticado **AES-256-GCM**.
2. **Derivação de Chave Multi-Plataforma:** A derivação PBKDF2 (SHA-256, 100.000 iterações) deve extrair entropia nativa do SO (Linux `/etc/machine-id`, macOS `IOPlatformUUID`, Windows `MachineGuid`) com fallback universal baseado em salt persistido em `~/.config/gch/.entropy` com permissões `0600`.
3. **Supervisão e Limpeza Atômica de Processos:** O `ProcessSupervisor` deve interceptar os sinais de término (`exit`, `SIGINT`, `SIGTERM`), garantindo a exclusão segura e imediata do arquivo temporário `.handoff_context.md`, eliminando contaminação contextual ou vazamento de segredos.
4. **Fechamento do Loop Cíclico (A ➔ B ➔ A):** O supervisor deve capturar o código de saída do agente filho e oferecer gatilho de retorno automático para o agente originador.

### Artigo VII — Test-Driven Development (TDD) & Spec-Driven Development (SDD)
1. **Nenhum Código Sem Especificação:** Nenhuma funcionalidade ou adaptador deve ser construído sem antes ter sua especificação formal (`.specify/specs/`) e plano técnico (`.specify/plans/`) aprovados.
2. **Ciclo TDD Estrito:** Testes automatizados (Vitest) devem ser concebidos simultaneamente ou antes da implementação. Todo PR ou commit deve manter 100% dos testes unitários passando.
3. **Build e Tipagem:** O projeto adota TypeScript estrito (`strict: true`), com validação dupla em tempo de compilação (`tsup` / `tsc`) e validação de schema em tempo de execução (`zod`).

---

## Convenções de Nomenclatura e Variáveis de Ambiente

- **Nome Oficial do Pacote:** `context-handoff-bridge`
- **Binário CLI:** `handoff` (ex: `handoff run`, `handoff mcp`, `handoff status`)
- **Variáveis de Ambiente Reconhecidas:**
  * `GCH_PROVIDER`: Provedor padrão (`gemini`, `anthropic`, `ollama`)
  * `GEMINI_API_KEY`: Chave de autenticação Google AI
  * `ANTHROPIC_API_KEY`: Chave de autenticação Anthropic
  * `OLLAMA_HOST`: Endpoint da API Ollama (padrão: `http://127.0.0.1:11434`)
  * `GCH_STRICT_GIT`: Força aborto em caso de branch drift (`true` / `false`)
- **Arquivos & Diretórios Canônicos em Disco:**
  * Configurações Locais: `~/.config/gch/`
  * Sessão Temporária Injetada: `./.handoff_context.md`
  * Snapshot Histórico da Sessão: `./.handoff/sessions/latest.json`
  * Especificações e Governança: `./.specify/`

---

## Governança

1. **Supremacia da Constituição:** Este documento sobrepõe-se a quaisquer decisões informais, instruções ad-hoc ou convenções de agentes.
2. **Processo de Emenda:** Qualquer alteração nos 7 artigos invariantes exige:
   - Registro de ADR correspondente justificando o impacto técnico;
   - Atualização formal dos testes e schemas Zod;
   - Incremento da versão da Constituição.

---

**Version**: 1.0.0 | **Ratified**: 2026-11-16 | **Status**: Active
