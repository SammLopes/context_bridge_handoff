import * as p from '@clack/prompts';
import chalk from 'chalk';
import type { AnyGraphNode } from '../types/nodes.js';
import type { HandoffExecutionResult } from '../core/engine.js';

export class InteractiveTUI {
  public renderIntro(): void {
    p.intro(chalk.bgCyan.black(' Context Handoff Bridge (GCH) '));
  }

  public renderOutro(message: string): void {
    p.outro(chalk.green(message));
  }

  public async promptTargetAgent(
    availableAgents: { name: string; displayName: string }[]
  ): Promise<string> {
    const selected = await p.select({
      message: 'Selecione o agente de IA de destino:',
      options: availableAgents.map((a) => ({
        value: a.name,
        label: a.displayName,
        hint: `Comando CLI: ${a.name}`,
      })),
    });

    if (p.isCancel(selected)) {
      p.cancel('Operação de handoff cancelada.');
      process.exit(0);
    }

    return selected as string;
  }

  public async promptUserDirective(): Promise<string> {
    const directive = await p.text({
      message: 'Diretiva do Operador (UserNode - Opcional):',
      placeholder: 'Ex: Foque exclusivamente nos testes e refatore a camada de rede',
      validate: (value) => {
        if (value && value.length > 300) {
          return 'A diretiva deve ter no máximo 300 caracteres.';
        }
      },
    });

    if (p.isCancel(directive)) {
      p.cancel('Operação de handoff cancelada.');
      process.exit(0);
    }

    return (directive as string) || '';
  }

  public async warnBranchDrift(currentBranch: string, previousBranch: string): Promise<boolean> {
    p.note(
      chalk.yellow(
        `Alerta de Inconsistência de Git:\nO snapshot anterior foi gerado na branch '${previousBranch}', mas o workspace atual está na branch '${currentBranch}'.`
      ),
      'Aviso de Branch Drift'
    );

    const proceed = await p.confirm({
      message: 'Deseja prosseguir com o handoff mesmo com a divergência de branch?',
      initialValue: true,
    });

    if (p.isCancel(proceed) || !proceed) {
      p.cancel('Handoff abortado devido ao descompasso de branches.');
      process.exit(0);
    }

    return true;
  }

  public async promptLoopReturn(completedAgent: string): Promise<boolean> {
    const shouldReturn = await p.confirm({
      message: `Sessão do agente '${completedAgent}' concluída. Deseja capturar o novo progresso e retornar para o agente anterior?`,
      initialValue: false,
    });

    return Boolean(shouldReturn && !p.isCancel(shouldReturn));
  }

  public renderSuccess(result: HandoffExecutionResult): void {
    const { session, hydration } = result;
    p.note(
      [
        `Sessão: ${chalk.cyan(session.session_id)}`,
        `Origem ➔ Destino: ${chalk.green(session.source_agent)} ➔ ${chalk.green(session.target_agent)}`,
        `Nós no Grafo: ${chalk.yellow(String(session.nodes.length))} (${hydration.prunedCount} podados)`,
        `Tokens Estimados: ${chalk.yellow(String(hydration.tokenCount))} / 45.000 max`,
        `Arquivo de Contexto: ${chalk.gray(hydration.contextFilePath)}`,
      ].join('\n'),
      'Handoff Preparado com Sucesso'
    );
  }
}
