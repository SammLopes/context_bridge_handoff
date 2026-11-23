# Context Handoff Bridge (GCH)

> **Infraestrutura determinística para transferência semântica de contexto entre agentes autônomos de linha de comando (CLI)**.

Elimine a fragmentação cognitiva, o desperdício de tokens e o atrito na alternância de ferramentas entre **Claude Code**, **Antigravity CLI (Agy)**, **OpenCode** e **Hermes**.

---

## 🎯 Por que o GCH?

Ao alternar entre agentes de IA no terminal (ex: sair do Claude Code e ir para o Agy CLI), o desenvolvedor normalmente enfrenta dois extremos prejudiciais:
1. **Perda de Contexto:** O novo agente inicia do zero ("amnésia"), exigindo que o humano repita objetivos, erros e decisões já tomadas.
2. **Dump de Logs Crus:** Colar históricos conversacionais inteiros satura a janela de contexto com ruído, alucinações e estoura limites de tokens.

O **Context Handoff Bridge** resolve esse dilema transformando logs de trabalho em um **Grafo de Conhecimento Semântico Transitivo** (nós tipados e arestas causais), hidratando o agente seguinte com um arquivo de contexto determinístico (`.handoff_context.md`) respeitando um teto estrito de **45.000 tokens**.

---

## 🏗️ Arquitetura do Pipeline (As 4 Etapas)

```mermaid
flowchart LR
    A["1. Extração\n(Adapters Claude/Agy)"] --> B["2. Síntese & Merge\n(LLM / Fallback Git)"]
    B --> C["3. Filtro Direcional\n(TUI / Servidor MCP)"]
    C --> D["4. Hidratação & Execução\n(45k Token Budget + POSIX)"]
```

1. **Extração:** Identifica e lê a transcrição da sessão recente do agente de origem.
2. **Síntese Semântica & Reconciliação:** O motor LLM (Gemini 2.0 Flash, Claude 3.5 Haiku ou Ollama local) extrai nós causais (`GoalNode`, `ErrorNode`, `DecisionNode`, `FileNode`) e reconcilia com a sessão anterior (`MergeEngine`). Caso falte conexão, o fallback estático via Git assume automaticamente.
3. **Filtro Direcional:** O operador humano pode interagir via TUI terminal para curadoria e injeção de diretivas (`UserNode`), ou agentes autônomos podem convocar via MCP.
4. **Hidratação & Supervisão:** Compilação do arquivo temporário `.handoff_context.md` (respeitando os 4 Tiers) e supervisão POSIX com expurgo automático ao término do processo.

---

## 🚀 Instalação e Uso

### Instalação Global
```bash
git clone https://github.com/seu-usuario/context-handoff-bridge.git
cd context-handoff-bridge
npm install
npm run build
npm link
```

### Comandos da CLI

#### 1. Transferência Interativa de Contexto (TUI)
Para transferir o contexto do projeto atual para outro agente:
```bash
handoff
```
*Abre a interface interativa com seleção do agente alvo, curadoria visual e inserção de diretivas.*

#### 2. Transição Direta (Headless / Não-interativa)
```bash
handoff agy --yes --prompt "Foque na escrita dos testes unitários"
```

#### 3. Inspecionar Último Estado
```bash
handoff status
```

#### 4. Gerenciamento Seguro de Credenciais
Cadastre suas chaves de API em cofre local cifrado com **AES-256-GCM** (entropia de máquina nativa):
```bash
handoff config set gemini "sua-chave-api"
handoff config set anthropic "sua-chave-api"
```

#### 5. Limpeza de Arquivos Temporários
```bash
handoff clean
```

---

## 🔌 Integração como Servidor MCP (Model Context Protocol)

O GCH opera como um servidor MCP sobre transporte `stdio`, permitindo que agentes com suporte a MCP convoquem transições contextuais autonomamente.

Para executar o servidor MCP:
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
* `get_latest_handoff`: Retorna o grafo semântico consolidado em formato JSON.
* `request_handoff`: Solicita a transferência contextual preparando o arquivo de hidratação.
* `list_supported_agents`: Lista os adaptadores instalados.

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

Consulte o documento completo em [`.specify/memory/constitution.md`](.specify/memory/constitution.md).

---

## 🧪 Testes Automatizados

O projeto mantém 100% de cobertura nos testes unitários e de integração:
```bash
npm test
```

---

**Licença:** MIT | **Versão:** 1.1.0
