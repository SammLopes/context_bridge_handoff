import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { AdapterFactory } from '../src/adapters/adapter.factory.js';
import { ClaudeAdapter } from '../src/adapters/claude.adapter.js';
import { AgyAdapter } from '../src/adapters/agy.adapter.js';
import { GenericCliAdapter } from '../src/adapters/generic.adapter.js';

describe('Fase 3: Camada de Adaptadores de Agentes', () => {
  let tmpWorkspace: string;
  let tmpClaudeHome: string;
  let tmpAgyHome: string;

  beforeEach(() => {
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-ws-test-'));
    tmpClaudeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-claude-test-'));
    tmpAgyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-agy-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
    fs.rmSync(tmpClaudeHome, { recursive: true, force: true });
    fs.rmSync(tmpAgyHome, { recursive: true, force: true });
  });

  describe('ClaudeAdapter', () => {
    it('deve detectar workspace contendo pasta .claude', async () => {
      fs.mkdirSync(path.join(tmpWorkspace, '.claude'));
      const adapter = new ClaudeAdapter(tmpClaudeHome);

      const detected = await adapter.detect(tmpWorkspace);
      expect(detected).toBe(true);
    });

    it('deve gerar comando de spawn com prompt correto', () => {
      const adapter = new ClaudeAdapter(tmpClaudeHome);
      const spawnConfig = adapter.getSpawnConfig(tmpWorkspace, '/path/context.md', 'Instrucao curta');

      expect(spawnConfig.command).toBe('claude');
      expect(spawnConfig.args).toContain('--prompt');
      expect(spawnConfig.args[1]).toContain('Instrucao curta');
    });
  });

  describe('AgyAdapter', () => {
    it('deve detectar workspace contendo .gemini', async () => {
      fs.mkdirSync(path.join(tmpWorkspace, '.gemini'));
      const adapter = new AgyAdapter(tmpAgyHome);

      const detected = await adapter.detect(tmpWorkspace);
      expect(detected).toBe(true);
    });

    it('deve extrair transcript de sessão recente se existir', async () => {
      const sessionDir = path.join(tmpAgyHome, 'session-abc-123', '.system_generated', 'logs');
      fs.mkdirSync(sessionDir, { recursive: true });
      fs.writeFileSync(path.join(sessionDir, 'transcript.jsonl'), '{"step": 1, "content": "Hello Agy"}');

      const adapter = new AgyAdapter(tmpAgyHome);
      const extracted = await adapter.extract(tmpWorkspace);

      expect(extracted.sourceAgent).toBe('agy');
      expect(extracted.rawTranscript).toContain('Hello Agy');
    });
  });

  describe('GenericCliAdapter', () => {
    it('deve retornar configuração de comando genérico', () => {
      const adapter = new GenericCliAdapter('custom-agent', 'custom-cli');
      const spawnConfig = adapter.getSpawnConfig(tmpWorkspace, '/tmp/ctx.md');

      expect(spawnConfig.command).toBe('custom-cli');
    });
  });

  describe('AdapterFactory', () => {
    it('deve listar os adaptadores padrão registrados', () => {
      const factory = new AdapterFactory();
      const list = factory.listAdapters();

      expect(list.length).toBeGreaterThanOrEqual(3);
      expect(list.some((a) => a.agentName === 'claude')).toBe(true);
      expect(list.some((a) => a.agentName === 'agy')).toBe(true);
      expect(list.some((a) => a.agentName === 'generic')).toBe(true);
    });

    it('deve autodetectar Claude se existir .claude no workspace', async () => {
      fs.mkdirSync(path.join(tmpWorkspace, '.claude'));
      const factory = new AdapterFactory();

      const detected = await factory.autoDetectSource(tmpWorkspace);
      expect(detected.agentName).toBe('claude');
    });
  });
});
