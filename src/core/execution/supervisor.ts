import fs from 'node:fs';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import type { HandoffSession } from '../../types/session.js';

export interface SupervisionOptions {
  childProcess: ChildProcess;
  workspacePath: string;
  session: HandoffSession;
  contextFileName?: string;
  onSessionExit?: (code: number | null, signal: NodeJS.Signals | null) => Promise<void> | void;
}

export class ProcessSupervisor {
  /**
   * Supervisiona ativamente o processo filho do agente, registrando handlers de encerramento,
   * garantindo limpeza atômica dos artefatos efêmeros e suportando loops cíclicos de transição.
   */
  public supervise(options: SupervisionOptions): Promise<number> {
    const {
      childProcess,
      workspacePath,
      contextFileName = '.handoff_context.md',
      onSessionExit
    } = options;

    const contextFilePath = path.join(workspacePath, contextFileName);

    // Registra gancho global caso o processo pai do GCH seja interrompido (Ctrl+C)
    const cleanupSignal = () => {
      this.cleanupContextFile(contextFilePath);
      process.exit(130);
    };

    process.once('SIGINT', cleanupSignal);
    process.once('SIGTERM', cleanupSignal);

    return new Promise((resolve) => {
      const finalize = async (code: number | null, signal: NodeJS.Signals | null) => {
        // 1. Remove listeners do pai
        process.removeListener('SIGINT', cleanupSignal);
        process.removeListener('SIGTERM', cleanupSignal);

        // 2. Limpeza atômica do artefato transitório
        this.cleanupContextFile(contextFilePath);

        // 3. Notifica callback de pós-execução (ex: oferta de handoff reverso)
        if (onSessionExit) {
          try {
            await onSessionExit(code, signal);
          } catch {
            // Callback falhou, não bloqueia o encerramento do supervisor
          }
        }

        resolve(code ?? (signal ? 1 : 0));
      };

      childProcess.once('exit', (code, signal) => {
        finalize(code, signal);
      });

      childProcess.once('error', () => {
        finalize(1, null);
      });
    });
  }

  /**
   * Remove o arquivo temporário de contexto de forma silenciosa e segura.
   */
  public cleanupContextFile(filePath: string): void {
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Ignora erro de exclusão se o arquivo já foi removido
    }
  }
}
