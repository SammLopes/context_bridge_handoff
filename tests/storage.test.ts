import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { SessionStore } from '../src/core/storage/session.store.js';
import type { HandoffSession } from '../src/types/session.js';

describe('Fase 2: SessionStore (Persistência em Disco)', () => {
  let tmpDir: string;
  let sessionStore: SessionStore;

  const sampleSession: HandoffSession = {
    schema_version: '1.1.0',
    session_id: 'test-session-storage',
    timestamp: '2026-11-22T20:00:00.000Z',
    workspace_path: '/tmp/test',
    source_agent: 'claude',
    target_agent: 'agy',
    git: {
      branch: 'main',
      commit_sha: '1234567',
      is_dirty: false,
      uncommitted_files: [],
    },
    nodes: [],
    edges: [],
  };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-storage-test-'));
    sessionStore = new SessionStore();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('deve salvar e carregar latest.json com sucesso', async () => {
    await sessionStore.saveLatest(tmpDir, sampleSession);

    const loaded = await sessionStore.loadLatest(tmpDir);
    expect(loaded).toBeDefined();
    expect(loaded?.session_id).toBe('test-session-storage');
    expect(loaded?.source_agent).toBe('claude');
  });

  it('deve retornar null se latest.json não existir', async () => {
    const loaded = await sessionStore.loadLatest(tmpDir);
    expect(loaded).toBeNull();
  });

  it('deve excluir latest.json via clearSession', async () => {
    await sessionStore.saveLatest(tmpDir, sampleSession);
    expect(await sessionStore.loadLatest(tmpDir)).not.toBeNull();

    await sessionStore.clearSession(tmpDir);
    expect(await sessionStore.loadLatest(tmpDir)).toBeNull();
  });
});
