import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { AdapterFactory } from '../src/adapters/adapter.factory.js';
import { ClaudeAdapter } from '../src/adapters/claude.adapter.js';
import { AgyAdapter } from '../src/adapters/agy.adapter.js';
import { GenericCliAdapter } from '../src/adapters/generic.adapter.js';
import { MAX_INLINE_PROMPT_LENGTH, MAX_TRANSCRIPT_CHARS } from '../src/adapters/base.adapter.js';

describe('Fase 3: Camada de Adaptadores de Agentes (Hardening)', () => {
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

    it('deve gerar comando de spawn em modo interativo respeitando estritamente o limite de 150 caracteres', () => {
      const adapter = new ClaudeAdapter(tmpClaudeHome);
      const longDirective = 'A'.repeat(250);
      const spawnConfig = adapter.getSpawnConfig(
        tmpWorkspace,
        '/very/deep/workspace/path/.handoff_context.md',
        longDirective
      );

      expect(spawnConfig.command).toBe('claude');
      expect(spawnConfig.args.length).toBe(1);
      expect(spawnConfig.args[0].length).toBeLessThanOrEqual(MAX_INLINE_PROMPT_LENGTH);
      expect(spawnConfig.args[0]).toContain('.handoff_context.md');
    });

    it('deve extrair apenas janela controlada de arquivos .jsonl em ~/.claude/projects', async () => {
      const sanitized = path.resolve(tmpWorkspace).replace(/[^a-zA-Z0-9_-]/g, '-');
      const projectDir = path.join(tmpClaudeHome, 'projects', sanitized);
      fs.mkdirSync(projectDir, { recursive: true });

      const bigLines = Array.from({ length: 100 }, (_, i) =>
        JSON.stringify({
          type: 'user',
          message: { role: 'user', content: `Msg ${i}: ${'x'.repeat(600)}` },
        })
      ).join('\n');
      fs.writeFileSync(path.join(projectDir, 'session.jsonl'), bigLines);

      const adapter = new ClaudeAdapter(tmpClaudeHome);
      const extracted = await adapter.extract(tmpWorkspace);

      expect(extracted.rawTranscript.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_CHARS);
      expect(extracted.rawTranscript).toContain('Msg 99:');
    });
  });

  describe('AgyAdapter', () => {
    it('deve detectar workspace contendo .gemini e evitar falso-positivo global quando brain não referencia o workspace', async () => {
      const unrelatedSessionDir = path.join(tmpAgyHome, 'session-other', '.system_generated', 'logs');
      fs.mkdirSync(unrelatedSessionDir, { recursive: true });
      fs.writeFileSync(
        path.join(unrelatedSessionDir, 'transcript.jsonl'),
        JSON.stringify({ type: 'USER_INPUT', content: 'Working in /other/repo' })
      );

      const adapter = new AgyAdapter(tmpAgyHome);
      expect(await adapter.detect(tmpWorkspace)).toBe(false);

      fs.mkdirSync(path.join(tmpWorkspace, '.gemini'));
      expect(await adapter.detect(tmpWorkspace)).toBe(true);
    });

    it('deve extrair transcript recente com recorte de janela controlado', async () => {
      const sessionDir = path.join(tmpAgyHome, 'session-abc-123', '.system_generated', 'logs');
      fs.mkdirSync(sessionDir, { recursive: true });
      fs.writeFileSync(path.join(sessionDir, 'transcript.jsonl'), '{"step": 1, "content": "Hello Agy"}');

      const adapter = new AgyAdapter(tmpAgyHome);
      const extracted = await adapter.extract(tmpWorkspace);

      expect(extracted.sourceAgent).toBe('agy');
      expect(extracted.rawTranscript).toContain('Hello Agy');
    });

    it('deve gerar spawn interativo com flag -i, limite de 150 caracteres e env HANDOFF_CONTEXT_FILE', () => {
      const adapter = new AgyAdapter(tmpAgyHome);
      const spawnConfig = adapter.getSpawnConfig(tmpWorkspace, '/tmp/ws/.handoff_context.md', 'Continuar PR');
      expect(spawnConfig.command).toBe('agy');
      expect(spawnConfig.args.length).toBe(2);
      expect(spawnConfig.args[0]).toBe('-i');
      expect(spawnConfig.args[1].length).toBeLessThanOrEqual(MAX_INLINE_PROMPT_LENGTH);
      expect(spawnConfig.args[1]).toContain('.handoff_context.md');
      expect(spawnConfig.env).toEqual({ HANDOFF_CONTEXT_FILE: '/tmp/ws/.handoff_context.md' });

      const longSpawnConfig = adapter.getSpawnConfig(
        tmpWorkspace,
        '/very/deep/workspace/path/.handoff_context.md',
        'B'.repeat(250)
      );
      expect(longSpawnConfig.args[0]).toBe('-i');
      expect(longSpawnConfig.args[1].length).toBeLessThanOrEqual(MAX_INLINE_PROMPT_LENGTH);
      expect(longSpawnConfig.args[1]).toContain('.handoff_context.md');
      expect(longSpawnConfig.env).toEqual({
        HANDOFF_CONTEXT_FILE: '/very/deep/workspace/path/.handoff_context.md',
      });
    });
  });

  describe('GenericCliAdapter', () => {
    it('deve retornar configuração de comando genérico sem interpolação de shell (previne command injection)', () => {
      const customAdapter = new GenericCliAdapter('custom-agent', 'custom-cli');
      const customConfig = customAdapter.getSpawnConfig(tmpWorkspace, '/tmp/.handoff_context.md');
      expect(customConfig.command).toBe('custom-cli');

      const shAdapter = new GenericCliAdapter('generic', 'sh');
      const malicious = 'ok"; rm -rf / # $(whoami)';
      const shConfig = shAdapter.getSpawnConfig(tmpWorkspace, '/tmp/.handoff_context.md', malicious);

      expect(shConfig.command).toBe('sh');
      // O script passado a -c é fixo e não contém o texto do usuário
      expect(shConfig.args[0]).toBe('-c');
      expect(shConfig.args[1]).toBe('printf "%s\\n" "$1"');
      expect(shConfig.args[2]).toBe('--');
      expect(shConfig.args[3]).toContain(malicious);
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
