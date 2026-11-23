import { Command } from 'commander';
import chalk from 'chalk';
import path from 'node:path';
import { HandoffEngine } from '../core/engine.js';
import { AdapterFactory } from '../adapters/adapter.factory.js';
import { InteractiveTUI } from './ui.js';
import { LayeredCredentialProvider } from '../security/credentials.provider.js';
import { HandoffMCPServer } from '../mcp/server.js';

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
      .version('1.1.0');

    // Comando padrão de transição
    this.program
      .argument('[targetAgent]', 'Nome do agente alvo (ex: claude, agy, generic)')
      .option('-w, --workspace <path>', 'Caminho do workspace', process.cwd())
      .option('-s, --source <agent>', 'Agente de origem (auto-detectado se omitido)')
      .option('-p, --prompt <directive>', 'Diretiva do usuário para o próximo agente')
      .option('-y, --yes', 'Executar sem confirmações interativas', false)
      .option('--non-interactive', 'Executar sem confirmações interativas (headless)', false)
      .option('--strict-git', 'Bloquear transição se houver descompasso de branches', false)
      .action(async (targetAgent, options) => {
        await this.handleTransition(targetAgent, options);
      });

    // Subcomando: status
    this.program
      .command('status')
      .description('Exibe o estado e nós do último handoff salvo no workspace')
      .option('-w, --workspace <path>', 'Caminho do workspace', process.cwd())
      .action(async (options) => {
        const workspacePath = path.resolve(options.workspace);
        const session = await this.engine.getLatestGraph(workspacePath);
        if (!session) {
          console.log(chalk.yellow('Nenhuma sessão de handoff encontrada neste workspace.'));
          return;
        }
        console.log(chalk.cyan(`=== Sessão de Handoff: ${session.session_id} ===`));
        console.log(`Origem: ${session.source_agent} ➔ Destino: ${session.target_agent}`);
        console.log(`Timestamp: ${session.timestamp}`);
        if (session.git) {
          console.log(`Git: ${session.git.branch} (${session.git.commit_sha})`);
        }
        console.log(`Nós: ${session.nodes.length} nós ativos`);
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
          console.log(hasKey ? chalk.green(`Chave para '${provider}' configurada e ativa.`) : chalk.yellow(`Nenhuma chave para '${provider}'.`));
        } else {
          console.log(chalk.cyan('Provedores suportados: gemini, anthropic, ollama (offline)'));
        }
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
      .description('Remove arquivos efêmeros de contexto (.handoff_context.md)')
      .option('-w, --workspace <path>', 'Caminho do workspace', process.cwd())
      .action(async (options) => {
        const workspacePath = path.resolve(options.workspace);
        await this.engine.clearSession(workspacePath);
        console.log(chalk.green('Arquivos temporários de handoff removidos com sucesso.'));
      });
  }

  public async handleTransition(targetAgentArg?: string, options?: any): Promise<void> {
    const workspacePath = path.resolve(options?.workspace || process.cwd());
    const isInteractive = !(options?.yes || options?.nonInteractive);

    if (isInteractive) {
      this.tui.renderIntro();
    }

    let targetAgent = targetAgentArg;
    if (!targetAgent && isInteractive) {
      const available = this.adapterFactory.listAdapters().map((a) => ({
        name: a.agentName,
        displayName: a.displayName,
      }));
      targetAgent = await this.tui.promptTargetAgent(available);
    }

    if (!targetAgent) {
      targetAgent = 'generic';
    }

    let userPrompt = options?.prompt;
    if (!userPrompt && isInteractive) {
      userPrompt = await this.tui.promptUserDirective();
    }

    const result = await this.engine.executeHandoff(
      {
        workspacePath,
        targetAgent,
        sourceAgent: options?.source,
        userPrompt,
        strictGit: options?.strictGit,
        onChildExit: async (code) => {
          if (isInteractive && code === 0) {
            const returnBack = await this.tui.promptLoopReturn(targetAgent!);
            if (returnBack) {
              console.log(chalk.cyan('Iniciando ciclo reverso A ➔ B ➔ A...'));
            }
          }
        },
      },
      true // Faz spawn do processo filho
    );

    if (isInteractive) {
      this.tui.renderSuccess(result);
    }

    if (result.supervisorPromise) {
      await result.supervisorPromise;
    }
  }

  public async run(args: string[] = process.argv): Promise<void> {
    await this.program.parseAsync(args);
  }

  public getProgram(): Command {
    return this.program;
  }
}
