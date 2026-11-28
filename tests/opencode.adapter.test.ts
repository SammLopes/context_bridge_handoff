import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  OpenCodeAdapter,
  AdapterFactory,
  HermesAdapter,
  MAX_INLINE_PROMPT_LENGTH,
  MAX_TRANSCRIPT_CHARS,
} from '../src/adapters/index.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
type SqliteDatabase = InstanceType<typeof DatabaseSync>;

function createOpenCodeDb(dbPath: string): SqliteDatabase {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE session (
      id TEXT PRIMARY KEY,
      directory TEXT,
      title TEXT,
      time_created INTEGER,
      time_updated INTEGER
    );
    CREATE TABLE message (
      id TEXT PRIMARY KEY,
      session_id TEXT,
      time_created INTEGER,
      time_updated INTEGER,
      data TEXT
    );
    CREATE TABLE part (
      id TEXT PRIMARY KEY,
      message_id TEXT,
      session_id TEXT,
      time_created INTEGER,
      time_updated INTEGER,
      data TEXT
    );
  `);
  return db;
}

describe('SPEC-002: OpenCodeAdapter (SQLite Real Schema & Hardening)', () => {
  let tmpWorkspace: string;
  let tmpOpencodeHome: string;
  let dbPath: string;
  let adapter: OpenCodeAdapter;

  beforeEach(() => {
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-opencode-ws-'));
    tmpOpencodeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-opencode-home-'));
    dbPath = path.join(tmpOpencodeHome, 'opencode.db');
    adapter = new OpenCodeAdapter(tmpOpencodeHome);
  });

  afterEach(() => {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
    fs.rmSync(tmpOpencodeHome, { recursive: true, force: true });
  });

  describe('detect', () => {
    it('deve retornar false quando opencode.db não existir', async () => {
      expect(await adapter.detect(tmpWorkspace)).toBe(false);
    });

    it('deve retornar false quando opencode.db existir mas não possuir sessão para o workspace', async () => {
      const db = createOpenCodeDb(dbPath);
      db.prepare(
        'INSERT INTO session (id, directory, title, time_created, time_updated) VALUES (?, ?, ?, ?, ?)'
      ).run('sess-other', '/tmp/unrelated-workspace', 'Other project', 1000, 2000);
      db.close();

      expect(await adapter.detect(tmpWorkspace)).toBe(false);
    });

    it('deve detectar positivamente workspace correspondente (incluindo realpath/symlink e caracteres especiais sem SQL injection)', async () => {
      const specialDir = path.join(tmpWorkspace, "repo'with-quote");
      fs.mkdirSync(specialDir, { recursive: true });
      const symlinkDir = path.join(tmpWorkspace, 'symlink-repo');
      fs.symlinkSync(specialDir, symlinkDir);

      const db = createOpenCodeDb(dbPath);
      db.prepare(
        'INSERT INTO session (id, directory, title, time_created, time_updated) VALUES (?, ?, ?, ?, ?)'
      ).run('sess-1', fs.realpathSync(specialDir), 'Special Repo', 1000, 5000);
      db.close();

      expect(await adapter.detect(specialDir)).toBe(true);
      expect(await adapter.detect(symlinkDir)).toBe(true);
    });
  });

  describe('extract', () => {
    it('deve extrair transcript multi-turno cronológico da sessão mais recente mapeando message.role e part.data (text e tool)', async () => {
      const db = createOpenCodeDb(dbPath);
      const insertSession = db.prepare(
        'INSERT INTO session (id, directory, title, time_created, time_updated) VALUES (?, ?, ?, ?, ?)'
      );
      const insertMsg = db.prepare(
        'INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)'
      );
      const insertPart = db.prepare(
        'INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?)'
      );

      // Sessão antiga (deve ser ignorada em favor da mais recente)
      insertSession.run('sess-old', tmpWorkspace, 'Old Session', 1000, 2000);
      insertMsg.run('m-old', 'sess-old', 1001, 1001, JSON.stringify({ role: 'user' }));
      insertPart.run(
        'p-old',
        'm-old',
        'sess-old',
        1002,
        1002,
        JSON.stringify({ type: 'text', text: 'Mensagem obsoleta da sessao antiga' })
      );

      // Sessão mais recente do workspace
      const expectedUpdated = 1764286800000;
      insertSession.run('sess-latest', tmpWorkspace, 'Latest Session', 3000, expectedUpdated);

      insertMsg.run('m1', 'sess-latest', 3010, 3010, JSON.stringify({ role: 'user' }));
      insertMsg.run('m2', 'sess-latest', 3020, 3020, JSON.stringify({ role: 'assistant' }));
      insertMsg.run('m3', 'sess-latest', 3030, 3030, JSON.stringify({ role: 'user' }));

      insertPart.run(
        'p1',
        'm1',
        'sess-latest',
        3011,
        3011,
        JSON.stringify({ type: 'text', text: 'Corrija o OpenCodeAdapter' })
      );
      insertPart.run(
        'p2',
        'm2',
        'sess-latest',
        3021,
        3021,
        JSON.stringify({ type: 'tool', tool: 'bash' })
      );
      insertPart.run(
        'p3',
        'm2',
        'sess-latest',
        3022,
        3022,
        JSON.stringify({ type: 'text', text: 'SQLite verificado com sucesso' })
      );
      insertPart.run(
        'p4',
        'm3',
        'sess-latest',
        3031,
        3031,
        JSON.stringify({ type: 'text', text: 'Rode a suite de testes completa' })
      );
      db.close();

      const extracted = await adapter.extract(tmpWorkspace);

      expect(extracted.sourceAgent).toBe('opencode');
      expect(extracted.lastModified).toBe(expectedUpdated);
      expect(extracted.rawTranscript).not.toContain('Mensagem obsoleta');
      expect(extracted.rawTranscript).toBe(
        [
          '[USER]: Corrija o OpenCodeAdapter',
          '[TOOL]: bash',
          '[ASSISTANT]: SQLite verificado com sucesso',
          '[USER]: Rode a suite de testes completa',
        ].join('\n')
      );
    });

    it('deve truncar transcript grande respeitando MAX_TRANSCRIPT_CHARS (32.000) e preservando os turnos mais recentes', async () => {
      const db = createOpenCodeDb(dbPath);
      db.prepare(
        'INSERT INTO session (id, directory, title, time_created, time_updated) VALUES (?, ?, ?, ?, ?)'
      ).run('sess-big', tmpWorkspace, 'Big Session', 1000, 9999);

      const insertMsg = db.prepare(
        'INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)'
      );
      const insertPart = db.prepare(
        'INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?)'
      );

      for (let i = 0; i < 120; i++) {
        const msgId = `msg-${i}`;
        const role = i % 2 === 0 ? 'user' : 'assistant';
        insertMsg.run(msgId, 'sess-big', 1000 + i, 1000 + i, JSON.stringify({ role }));
        insertPart.run(
          `part-${i}`,
          msgId,
          'sess-big',
          1000 + i,
          1000 + i,
          JSON.stringify({ type: 'text', text: `Turn-${i}: ${'x'.repeat(500)}` })
        );
      }
      db.close();

      const extracted = await adapter.extract(tmpWorkspace);

      expect(extracted.sourceAgent).toBe('opencode');
      expect(extracted.rawTranscript.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_CHARS);
      expect(extracted.rawTranscript).toContain('Turn-119:');
      expect(extracted.rawTranscript).not.toContain('Turn-0:');
    });

    it('deve retornar fallback descritivo quando opencode.db não existir ou não houver sessão para o workspace', async () => {
      const extractedMissing = await adapter.extract(tmpWorkspace);
      expect(extractedMissing.sourceAgent).toBe('opencode');
      expect(extractedMissing.rawTranscript).toContain('OpenCode CLI transcript extracted at');

      const db = createOpenCodeDb(dbPath);
      db.close();

      const extractedEmpty = await adapter.extract(tmpWorkspace);
      expect(extractedEmpty.sourceAgent).toBe('opencode');
      expect(extractedEmpty.rawTranscript).toContain('OpenCode CLI transcript extracted at');
    });
  });

  describe('getSpawnConfig', () => {
    it('deve gerar comando opencode com ["--prompt", prompt], prompt <= 150 chars e env HANDOFF_CONTEXT_FILE', () => {
      const longDirective = 'A'.repeat(250);
      const contextPath = '/very/deep/workspace/path/.handoff_context.md';
      const spawnConfig = adapter.getSpawnConfig(tmpWorkspace, contextPath, longDirective);

      expect(spawnConfig.command).toBe('opencode');
      expect(spawnConfig.args).toHaveLength(2);
      expect(spawnConfig.args[0]).toBe('--prompt');
      expect(spawnConfig.args[1].length).toBeLessThanOrEqual(MAX_INLINE_PROMPT_LENGTH);
      expect(spawnConfig.args[1]).toContain('.handoff_context.md');
      expect(spawnConfig.env).toEqual({ HANDOFF_CONTEXT_FILE: contextPath });
    });

    it('deve passar metacaracteres de shell como argumento direto sem shell interpolation', () => {
      const malicious = 'ok"; rm -rf / # $(whoami)';
      const spawnConfig = adapter.getSpawnConfig(
        tmpWorkspace,
        '/tmp/.handoff_context.md',
        malicious
      );

      expect(spawnConfig.command).toBe('opencode');
      expect(spawnConfig.args).toHaveLength(2);
      expect(spawnConfig.args[0]).toBe('--prompt');
      expect(spawnConfig.args[1]).toContain(malicious);
      expect(spawnConfig.args[1].length).toBeLessThanOrEqual(MAX_INLINE_PROMPT_LENGTH);
      expect(spawnConfig.env).toEqual({ HANDOFF_CONTEXT_FILE: '/tmp/.handoff_context.md' });
    });
  });

  describe('AdapterFactory', () => {
    it('deve registrar todos os 5 adaptadores (claude, agy, opencode, hermes, generic)', () => {
      const factory = new AdapterFactory();
      const names = factory.listAdapters().map((a) => a.agentName);

      expect(names).toEqual(['claude', 'agy', 'opencode', 'hermes', 'generic']);
      expect(factory.getAdapter('opencode')).toBeInstanceOf(OpenCodeAdapter);
    });

    it('deve autodetectar opencode antes de hermes e generic quando opencode.db contiver sessão para o workspace', async () => {
      const db = createOpenCodeDb(dbPath);
      db.prepare(
        'INSERT INTO session (id, directory, title, time_created, time_updated) VALUES (?, ?, ?, ?, ?)'
      ).run('sess-detect', tmpWorkspace, 'Detect Test', 1000, 5000);
      db.close();

      const tmpHermesHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-hermes-empty-'));
      try {
        const factory = new AdapterFactory();
        factory.register(new OpenCodeAdapter(tmpOpencodeHome));
        factory.register(new HermesAdapter(tmpHermesHome));

        const detected = await factory.autoDetectSource(tmpWorkspace);
        expect(detected.agentName).toBe('opencode');
      } finally {
        fs.rmSync(tmpHermesHome, { recursive: true, force: true });
      }
    });
  });
});
