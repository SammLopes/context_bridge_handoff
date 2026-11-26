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
  /**
   * Define se o supervisor deve encerrar o processo pai via process.exit() ao receber SIGINT/SIGTERM.
   * Padrão: true (pode ser desabilitado em testes unitários).
   */
  exitOnSignal?: boolean;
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
      onSessionExit,
      exitOnSignal = true,
    } = options;

    const contextFilePath = path.join(workspacePath, contextFileName);

    return new Promise((resolve) => {
      let finalized = false;

      const detachSignalHandlers = () => {
        process.removeListener('SIGINT', onSigInt);
        process.removeListener('SIGTERM', onSigTerm);
      };

      const finalize = async (code: number | null, signal: NodeJS.Signals | null) => {
        if (finalized) return;
        finalized = true;

        // 1. Remove listeners do pai
        detachSignalHandlers();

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

      const handleParentSignal = (sig: NodeJS.Signals, exitCode: number) => {
        detachSignalHandlers();

        // Encaminha término ao processo filho antes da limpeza
        try {
          if (!childProcess.killed && childProcess.exitCode === null) {
            childProcess.kill('SIGTERM');
          }
        } catch {
          // Processo filho já finalizado
        }

        this.cleanupContextFile(contextFilePath);

        if (exitOnSignal) {
          finalized = true;
          process.exit(exitCode);
        } else {
          void finalize(null, sig);
        }
      };

      const onSigInt = () => handleParentSignal('SIGINT', 130);
      const onSigTerm = () => handleParentSignal('SIGTERM', 143);

      process.once('SIGINT', onSigInt);
      process.once('SIGTERM', onSigTerm);

      childProcess.once('exit', (code, signal) => {
        void finalize(code, signal);
      });

      childProcess.once('close', (code, signal) => {
        void finalize(code, signal);
      });

      childProcess.once('error', () => {
        void finalize(1, null);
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
