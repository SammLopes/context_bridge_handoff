# Instruções para agentes de IA

Este arquivo vale para qualquer agente que trabalhe neste repositório (Claude Code, Codex, OpenCode, Gemini/Antigravity e outros).

## Quando o usuário pedir para instalar ou configurar o projeto

Siga os passos **nesta ordem**. Não pule nenhum, e relate o resultado de cada um.

1. **Pré-requisitos.** Confira `node --version` (precisa ser 22 ou mais) e `git --version`.
   Se faltar algum, pare e diga ao usuário o que instalar. Não instale Node nem git por conta própria.

2. **Instalação.** Na raiz do repositório, rode:

   ```bash
   npm run setup
   ```

   Ele roda `npm ci`, `npm run build`, `npm link` e `handoff doctor`, nessa ordem.
   - Se o `npm link` falhar com `EACCES`, o prefixo global do npm pertence ao root. **Não use `sudo`.**
     Pare e explique ao usuário as opções: configurar um prefixo do npm na própria home
     (`npm config set prefix ~/.local`) ou usar um gerenciador de versões (nvm, fnm).
   - Se outro passo falhar, mostre o erro e pare.

3. **Diagnóstico.** Rode `handoff doctor --json` e leia o resultado.
   - `ok: false` significa que falta algo obrigatório (`required: true`): resolva antes de seguir.
   - Os demais itens são avisos. Sem chave e sem Ollama, o handoff funciona, mas cai no fallback sem LLM.

4. **Registro do MCP.** Pergunte ao usuário em quais agentes ele quer o servidor MCP. Isso altera a
   configuração pessoal dele, então **só registre com a confirmação**.
   - Claude Code: `claude mcp add handoff -- handoff mcp`
   - Outros agentes: o servidor é stdio, com comando `handoff` e argumentos `["mcp"]`. Siga a
     documentação de MCP do próprio agente; não invente o formato do arquivo de configuração.

5. **Chaves de API.** O agente **nunca** pede, recebe, lê ou grava chave de API.
   - Oriente o usuário a exportar `GEMINI_API_KEY` ou `ANTHROPIC_API_KEY` no próprio shell (ou no
     cofre de segredos que ele usa).
   - Não rode `handoff config set`: ele recebe a chave como argumento e a deixa no histórico do shell.
   - Se o usuário colar uma chave no chat, avise que ela vazou e que deve ser trocada.

6. **Conclusão.** Rode `handoff doctor` de novo e entregue ao usuário um resumo: o que foi instalado,
   em quais agentes o MCP foi registrado, e quais avisos ficaram (com o que fazer em cada um).

Se o agente já estiver conectado ao MCP do GCH, a tool `check_setup` devolve o mesmo diagnóstico do
`handoff doctor`.
