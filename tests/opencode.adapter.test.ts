import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { OpenCodeAdapter } from '../src/adapters/opencode.adapter.js';
import { AdapterFactory } from '../src/adapters/adapter.factory.js';
import { MAX_INLINE_PROMPT_LENGTH, MAX_TRANSCRIPT_CHARS } from '../src/adapters/base.adapter.js';

describe('OpenCodeAdapter', () => {
  let tmpWorkspace: string;
  let tmpOpencodeHome: string;
  let adapter: OpenCodeAdapter;

  beforeEach(() => {
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-ws-test-'));
    tmpOpencodeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-opencode-test-'));
    adapter = new OpenCodeAdapter(tmpOpencodeHome);
  });

  afterEach(() => {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
    fs.rmSync(tmpOpencodeHome, { recursive: true, force: true });
  });

  describe('detect', () => {
    it('deve detectar workspace contendo pasta storage do OpenCode', async () => {
      const opencodeDir = path.join(tmpWorkspace, '.local', 'share', 'opencode');
      fs.mkdirSync(opencodeDir, { recursive: true });
      const storageDir = path.join(opencodeDir, 'storage');
      fs.mkdirSync(storageDir, { recursive: true });

      const detected = await adapter.detect(tmpWorkspace);
      expect(detected).toBe(true);
    });

    it('deve retornar false quando pasta storage não existir', async () => {
      const detected = await adapter.detect(tmpWorkspace);
      expect(detected).toBe(false);
    });
  });

  describe('extract', () => {
    it('deve extrair transcript do log com truncamento controlado', async () => {
      const logDir = path.join(tmpOpencodeHome, 'log');
      fs.mkdirSync(logDir, { recursive: true });

      const bigContent = Array.from({ length: 200 }, (_, i) =>
        JSON.stringify({ type: 'USER_INPUT', content: `Msg ${i}: ${'x'.repeat(80)}` })
      ).join('\n');
      fs.writeFileSync(path.join(logDir, 'opencode.log'), bigContent);

      const extracted = await adapter.extract(tmpWorkspace);

      expect(extracted.sourceAgent).toBe('opencode');
      expect(extracted.rawTranscript.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_CHARS);
    });

    it('deve retornar fallback descritivo quando log não existir', async () => {
      const extracted = await adapter.extract(tmpWorkspace);

      expect(extracted.sourceAgent).toBe('opencode');
      expect(extracted.rawTranscript).toContain('OpenCode CLI transcript');
    });
  });

  describe('getSpawnConfig', () => {
    it('deve gerar comando opencode com prompt <= 150 chars', () => {
      const longDirective = 'A'.repeat(250);
      const spawnConfig = adapter.getSpawnConfig(
        tmpWorkspace,
        '/very/deep/workspace/path/.handoff_context.md',
        longDirective
      );

      expect(spawnConfig.command).toBe('opencode');
      expect(spawnConfig.args.length).toBe(1);
      expect(spawnConfig.args[0].length).toBeLessThanOrEqual(MAX_INLINE_PROMPT_LENGTH);
      expect(spawnConfig.args[0]).toContain('.handoff_context.md');
    });

    it('deve incluir HANDOFF_CONTEXT_FILE no env', () => {
      const spawnConfig = adapter.getSpawnConfig(
        tmpWorkspace,
        '/tmp/.handoff_context.md',
        'Continuar trabalho'
      );

      expect(spawnConfig.env).toEqual({ HANDOFF_CONTEXT_FILE: '/tmp/.handoff_context.md' });
    });

    it('entrega prompt como argumento posicional sem shell interpolation', () => {
      const malicious = 'ok"; rm -rf / # $(whoami)';
      const spawnConfig = adapter.getSpawnConfig(
        tmpWorkspace,
        '/tmp/.handoff_context.md',
        malicious
      );

      // Segurança: comando 'opencode' com argumento posicional -- nenhuma interpolação de shell
      expect(spawnConfig.command).toBe('opencode');
      expect(spawnConfig.args.length).toBe(1);
      expect(spawnConfig.args[0].length).toBeLessThanOrEqual(MAX_INLINE_PROMPT_LENGTH);
      // O prompt é passado como argumento direto; a segurança vem do padrão de spawn,
      // não de sanitização do texto do usuário.
      expect(spawnConfig.args[0]).toContain('.handoff_context.md');
    });
  });

  describe('AdapterFactory', () => {
    it('deve registar OpenCodeAdapter como disponivel', () => {
      const factory = new AdapterFactory();
      const list = factory.listAdapters();

      expect(list.some((a) => a.agentName === 'opencode')).toBe(true);
    });

    it('deve autodetectar OpenCode se pasta storage existir no workspace', async () => {
      const opencodeDir = path.join(tmpWorkspace, '.local', 'share', 'opencode');
      fs.mkdirSync(opencodeDir, { recursive: true });
      const storageDir = path.join(opencodeDir, 'storage');
      fs.mkdirSync(storageDir, { recursive: true });

      const factory = new AdapterFactory();
      const detected = await factory.autoDetectSource(tmpWorkspace);
      expect(detected.agentName).toBe('opencode');
    });

    it('deve preferir OpenCode sobre generic quando ambos forem aplicaveis', async () => {
      const opencodeDir = path.join(tmpWorkspace, '.local', 'share', 'opencode');
      fs.mkdirSync(opencodeDir, { recursive: true });
      const storageDir = path.join(opencodeDir, 'storage');
      fs.mkdirSync(storageDir, { recursive: true });

      const factory = new AdapterFactory();
      const detected = await factory.autoDetectSource(tmpWorkspace);
      expect(detected.agentName).toBe('opencode');
    });
  });
});