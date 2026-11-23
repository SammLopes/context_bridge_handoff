import fs from 'node:fs';
import path from 'node:path';
import type { HandoffSession } from '../../types/session.js';
import { HandoffSessionSchema } from '../../types/session.js';

export class SessionStore {
  /**
   * Salva o snapshot da sessão como o estado mais recente (`latest.json`)
   * e opcionalmente em histórico rotativo.
   */
  public async saveLatest(workspacePath: string, session: HandoffSession): Promise<void> {
    const sessionsDir = path.join(workspacePath, '.handoff', 'sessions');
    if (!fs.existsSync(sessionsDir)) {
      fs.mkdirSync(sessionsDir, { recursive: true, mode: 0o700 });
    }

    const latestFile = path.join(sessionsDir, 'latest.json');
    const content = JSON.stringify(session, null, 2);
    fs.writeFileSync(latestFile, content, { mode: 0o600 });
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
   * Exclui o arquivo de estado recente.
   */
  public async clearSession(workspacePath: string): Promise<void> {
    const latestFile = path.join(workspacePath, '.handoff', 'sessions', 'latest.json');
    if (fs.existsSync(latestFile)) {
      fs.unlinkSync(latestFile);
    }
  }
}
