import fs from 'node:fs';
import path from 'node:path';
import type { HandoffSession } from '../../types/session.js';
import { HandoffSessionSchema } from '../../types/session.js';

export class SessionStore {
  /**
   * Salva o snapshot da sessão como o estado mais recente (`latest.json`)
   * utilizando escrita atômica (arquivo temporário + renameSync) para evitar corrupção em caso de SIGINT.
   */
  public async saveLatest(workspacePath: string, session: HandoffSession): Promise<void> {
    const sessionsDir = path.join(workspacePath, '.handoff', 'sessions');
    if (!fs.existsSync(sessionsDir)) {
      fs.mkdirSync(sessionsDir, { recursive: true, mode: 0o700 });
    }

    const latestFile = path.join(sessionsDir, 'latest.json');
    const tmpFile = path.join(sessionsDir, `latest.${process.pid}.${Date.now()}.tmp`);
    const content = JSON.stringify(session, null, 2);

    fs.writeFileSync(tmpFile, content, { mode: 0o600 });
    fs.renameSync(tmpFile, latestFile);
  }

  /**
   * Carrega e valida o último estado persistido do grafo.
   */
  public async loadLatest(workspacePath: string): Promise<HandoffSession | null> {
    const latestFile = path.join(workspacePath, '.handoff', 'sessions', 'latest.json');
    if (!fs.existsSync(latestFile)) {
      return null;
    }

    try {
      const raw = fs.readFileSync(latestFile, 'utf8');
      const parsed = JSON.parse(raw);
      return HandoffSessionSchema.parse(parsed);
    } catch {
      return null;
    }
  }

  /**
   * Remove apenas os artefatos efêmeros transitórios (.handoff_context.md) preservando o histórico latest.json.
   */
  public async clearTransientArtifacts(
    workspacePath: string,
    contextFileName: string = '.handoff_context.md'
  ): Promise<void> {
    const contextFile = path.join(workspacePath, contextFileName);
    if (fs.existsSync(contextFile)) {
      fs.unlinkSync(contextFile);
    }
  }

  /**
   * Exclui o arquivo de estado recente (latest.json).
   */
  public async clearSession(workspacePath: string): Promise<void> {
    const latestFile = path.join(workspacePath, '.handoff', 'sessions', 'latest.json');
    if (fs.existsSync(latestFile)) {
      fs.unlinkSync(latestFile);
    }
  }
}
