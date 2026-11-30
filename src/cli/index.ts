import { Command } from 'commander';
import chalk from 'chalk';
import path from 'node:path';
import { HandoffEngine } from '../core/engine.js';
import { AdapterFactory } from '../adapters/adapter.factory.js';
import { InteractiveTUI } from './ui.js';
import { LayeredCredentialProvider } from '../security/credentials.provider.js';
import { HandoffMCPServer } from '../mcp/server.js';
import { runDoctor } from '../core/doctor.js';

export class HandoffCLI {
  private readonly program: Command;
  private readonly engine: HandoffEngine;
  private readonly adapterFactory: AdapterFactory;
  private readonly tui: InteractiveTUI;
  private readonly credsProvider: LayeredCredentialProvider;

  constructor(
    engine?: HandoffEngine,
    adapterFactory?: AdapterFactory,
    tui?: InteractiveTUI,
    credsProvider?: LayeredCredentialProvider
  ) {
    this.engine = engine || new HandoffEngine();
    this.adapterFactory = adapterFactory || new AdapterFactory();
    this.tui = tui || new InteractiveTUI();
    this.credsProvider = credsProvider || new LayeredCredentialProvider();
    this.program = new Command();
    this.setupCommands();
  }

  public setupCommands(): void {
    this.program
      .name('handoff')
      .description('Context Handoff Bridge: Transferência semântica e determinística de contexto entre agentes CLI')
      .version('1.1.0')
      .enablePositionalOptions();

    // Comando padrão de transição
    this.program
      .argument('[targetAgent]', 'Nome do agente alvo (ex: claude, agy, generic)')
      .option('-w, --workspace <path>', 'Caminho do workspace', process.cwd())
      .option('-s, --source <agent>', 'Agente de origem (auto-detectado se omitido)')
      .option('-p, --prompt <directive>', 'Diretiva do usuário para o próximo agente')
      .option('-y, --yes', 'Executar sem confirmações interativas', false)
      .option('--non-interactive', 'Executar sem confirmações interativas (headless)', false)
      .option('--strict-git', 'Bloquear transição se houver descompasso de branches')
      .action(async (targetAgent, options) => {
        await this.handleTransition(targetAgent, options);
      });

    // Subcomando: status
    this.program
      .command('status')
      .description('Exibe o estado, resumo de nós por tipo e consistência Git do último handoff')
      .option('-w, --workspace <path>', 'Caminho do workspace', process.cwd())
      .action(async (options) => {
        const workspacePath = path.resolve(options.workspace);
        const session = await this.engine.getLatestGraph(workspacePath);
        if (!session) {
          console.log(chalk.yellow('Nenhuma sessão de handoff encontrada neste workspace.'));
          return;
        }
        const branchValidation = await this.engine.validateBranch(workspacePath);

        console.log(chalk.cyan(`=== Sessão de Handoff: ${session.session_id} ===`));
        console.log(`Origem: ${session.source_agent} ➔ Destino: ${session.target_agent}`);
        console.log(`Timestamp: ${session.timestamp}`);
        if (session.git) {
          const driftStatus = branchValidation.isConsistent
            ? chalk.green('consistente')
            : chalk.red(`DRIFT (atual: ${branchValidation.currentBranch})`);
          console.log(`Git Snapshot: ${session.git.branch} (${session.git.commit_sha}) — ${driftStatus}`);
        }

        const countsByType = session.nodes.reduce<Record<string, number>>((acc, node) => {
          acc[node.type] = (acc[node.type] || 0) + 1;
          return acc;
        }, {});

        console.log(`Nós: ${session.nodes.length} | Arestas: ${session.edges.length}`);
        for (const [type, count] of Object.entries(countsByType)) {
          console.log(`  - ${type}: ${count}`);
        }
        if (branchValidation.warningMessage) {
          console.log(chalk.yellow(branchValidation.warningMessage));
        }
      });

    // Subcomando: config
    this.program
      .command('config')
      .description('Gerencia credenciais cifradas locais dos provedores LLM')
      .argument('<action>', 'Ação: set | get | list')
      .argument('[provider]', 'Nome do provedor (gemini, anthropic)')
      .argument('[key]', 'Valor da API Key')
      .action(async (action, provider, key) => {
        if (action === 'set' && provider && key) {
          await this.credsProvider.setApiKey(provider, key);
          console.log(chalk.green(`Chave para '${provider}' salva com sucesso em cofre cifrado local!`));
        } else if (action === 'get' && provider) {
          const hasKey = await this.credsProvider.hasValidKey(provider);
          console.log(
            hasKey
              ? chalk.green(`Chave para '${provider}' configurada e ativa.`)
              : chalk.yellow(`Nenhuma chave para '${provider}'.`)
          );
        } else {
          const hasGemini = await this.credsProvider.hasValidKey('gemini');
          const hasAnthropic = await this.credsProvider.hasValidKey('anthropic');
          const ollamaHost = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
          const forcedProvider = process.env.GCH_PROVIDER;

          console.log(chalk.cyan('=== Provedores LLM (Context Handoff Bridge) ==='));
          console.log(`  - gemini:    ${hasGemini ? chalk.green('ativo (chave configurada)') : chalk.gray('inativo')}`);
          console.log(`  - anthropic: ${hasAnthropic ? chalk.green('ativo (chave configurada)') : chalk.gray('inativo')}`);
          console.log(`  - ollama:    ${chalk.green(`disponível offline (${ollamaHost})`)}`);
          if (forcedProvider) {
            console.log(chalk.yellow(`Provedor forçado via GCH_PROVIDER: ${forcedProvider}`));
          }
        }
      });

    // Subcomando: doctor
    this.program
      .command('doctor')
      .description('Diagnostica a instalação e o ambiente (só leitura); sai com código 1 se faltar algo obrigatório')
      .option('-w, --workspace <path>', 'Caminho do workspace', process.cwd())
      .option('--json', 'Saída em JSON, para agentes', false)
      .action(async (options) => {
        const report = await runDoctor(path.resolve(options.workspace));
        if (options.json) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          console.log(chalk.cyan('=== handoff doctor ==='));
          for (const c of report.checks) {
            const mark = c.ok ? chalk.green('✓') : c.required ? chalk.red('✗') : chalk.yellow('!');
            console.log(`  ${mark} ${c.name}: ${c.detail}`);
          }
          console.log(report.ok ? chalk.green('Pronto para uso.') : chalk.red('Falta algo obrigatório (✗).'));
        }
        if (!report.ok) process.exitCode = 1;
      });

    // Subcomando: mcp
    this.program
      .command('mcp')
      .description('Inicia o servidor Model Context Protocol sobre stdio')
      .action(async () => {
        const mcpServer = new HandoffMCPServer(this.engine, this.adapterFactory);
        await mcpServer.start();
      });

    // Subcomando: clean
    this.program
      .command('clean')
      .description('Remove artefato efêmero (.handoff_context.md); use --all para apagar também o histórico latest.json')
      .option('-w, --workspace <path>', 'Caminho do workspace', process.cwd())
      .option('--all', 'Remove também o snapshot histórico (.handoff/sessions/latest.json)', false)
      .action(async (options) => {
        const workspacePath = path.resolve(options.workspace);
        if (options.all) {
          await this.engine.clearSession(workspacePath);
          console.log(chalk.green('Artefato efêmero e histórico de sessão (.handoff/sessions/latest.json) removidos com sucesso.'));
        } else {
          await this.engine.cleanTransient(workspacePath);
          console.log(chalk.green('Arquivo efêmero .handoff_context.md removido com sucesso (histórico preservado).'));
        }
      });
  }

  public async handleTransition(targetAgentArg?: string, options?: any): Promise<void> {
    const workspacePath = path.resolve(options?.workspace || process.cwd());
    const isInteractive = !(options?.yes || options?.nonInteractive);

    // Modo Headless / Não-interativo (--yes ou --non-interactive)
    if (!isInteractive) {
      const targetAgent = targetAgentArg || 'generic';
      const result = await this.engine.executeHandoff(
        {
          workspacePath,
          targetAgent,
          sourceAgent: options?.source,
          userPrompt: options?.prompt,
          strictGit: options?.strictGit,
        },
        true
      );

      if (result.supervisorPromise) {
        await result.supervisorPromise;
      }
      return;
    }

    // Modo Interativo (TUI completa + Curadoria + Branch Drift + Loop Reverso A -> B -> A)
    this.tui.renderIntro();

    let currentSource: string | undefined = options?.source;
    let currentTarget: string | undefined = targetAgentArg;
    let currentPrompt: string | undefined = options?.prompt;

    while (true) {
      if (!currentTarget) {
        const available = this.adapterFactory.listAdapters().map((a) => ({
          name: a.agentName,
          displayName: a.displayName,
        }));
        currentTarget = await this.tui.promptTargetAgent(available);
      }

      if (!currentPrompt) {
        currentPrompt = await this.tui.promptUserDirective();
      }

      // 1. Preparar handoff (extração + compressão/merge + checagem Git)
      const prepared = await this.engine.prepareHandoff({
        workspacePath,
        targetAgent: currentTarget,
        sourceAgent: currentSource,
        userPrompt: currentPrompt,
        strictGit: options?.strictGit,
      });

      // 2. Alertar sobre branch drift antes de hidratar/lançar
      if (!prepared.branchValidation.isConsistent && prepared.branchValidation.previousBranch) {
        await this.tui.warnBranchDrift(
          prepared.branchValidation.currentBranch,
          prepared.branchValidation.previousBranch
        );
      }

      // 3. Curadoria interativa dos nós do grafo (Tier 1 blindado)
      const curatedNodes =
        prepared.session.nodes.length > 0
          ? await this.tui.curateNodes(prepared.session.nodes)
          : undefined;

      // 4. Persistir snapshot + hidratar .handoff_context.md + adapter.inject()
      const { session, hydration } = await this.engine.commitAndHydrate(prepared, curatedNodes);

      // 5. Renderizar resumo ANTES de entregar o terminal ao agente filho
      this.tui.renderSuccess({
        session,
        branchValidation: prepared.branchValidation,
        hydration,
        compressionMeta: prepared.compressionMeta,
      });

      // 6. Lançar agente filho e aguardar encerramento supervisionado
      const { supervisorPromise } = this.engine.launchAgent(prepared, session, hydration, {
        userPrompt: currentPrompt,
      });
      const exitCode = await supervisorPromise;

      // 7. Ciclo Reverso Real (A -> B -> A)
      if (exitCode === 0) {
        const returnBack = await this.tui.promptLoopReturn(prepared.targetAgent);
        if (returnBack) {
          console.log(
            chalk.cyan(
              `Iniciando ciclo reverso ${prepared.targetAgent} ➔ ${prepared.sourceAgent}...`
            )
          );
          currentSource = prepared.targetAgent;
          currentTarget = prepared.sourceAgent;
          currentPrompt = undefined; // Permite informar nova diretiva no retorno
          continue;
        }
      }

      this.tui.renderOutro('Sessão de Context Handoff encerrada com segurança.');
      break;
    }
  }

  public async run(args: string[] = process.argv): Promise<void> {
    await this.program.parseAsync(args);
  }

  public getProgram(): Command {
    return this.program;
  }
}
