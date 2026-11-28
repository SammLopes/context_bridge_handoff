import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  AdapterFactory,
  HermesAdapter,
  MAX_INLINE_PROMPT_LENGTH,
  MAX_TRANSCRIPT_CHARS,
} from '../src/adapters/index.js';

describe('SPEC-003: HermesAdapter & AdapterFactory Integration', () => {
  let tmpWorkspace: string;
  let tmpHermesHome: string;

  beforeEach(() => {
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-hermes-ws-'));
    tmpHermesHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-hermes-home-'));
  });

  afterEach(() => {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
    fs.rmSync(tmpHermesHome, { recursive: true, force: true });
  });

  describe('Identidade e Detecção Positiva/Negativa', () => {
    it('deve expor agentName="hermes" e displayName="Hermes CLI"', () => {
      const adapter = new HermesAdapter(tmpHermesHome);
      expect(adapter.agentName).toBe('hermes');
      expect(adapter.displayName).toBe('Hermes CLI');
    });

    it('deve retornar false quando baseDir não existir ou contiver apenas skills/', async () => {
      const missingAdapter = new HermesAdapter(path.join(tmpHermesHome, 'missing'));
      expect(await missingAdapter.detect(tmpWorkspace)).toBe(false);

      const skillsDir = path.join(tmpHermesHome, 'skills', 'demo-skill');
      fs.mkdirSync(skillsDir, { recursive: true });
      fs.writeFileSync(
        path.join(skillsDir, 'SKILL.md'),
        `# Skill referencing ${tmpWorkspace} must be ignored`
      );

      const adapter = new HermesAdapter(tmpHermesHome);
      expect(await adapter.detect(tmpWorkspace)).toBe(false);
    });

    it('deve detectar sessão .jsonl em sessions/ normalizando workspacePath', async () => {
      const sessionsDir = path.join(tmpHermesHome, 'sessions');
      fs.mkdirSync(sessionsDir, { recursive: true });
      fs.writeFileSync(
        path.join(sessionsDir, 'session-1.jsonl'),
        JSON.stringify({ role: 'user', content: `Working inside ${tmpWorkspace}` })
      );

      const adapter = new HermesAdapter(tmpHermesHome);
      const unnormalized = `${path.join(tmpWorkspace, 'nested', '..')}/`;
      expect(await adapter.detect(unnormalized)).toBe(true);
    });

    it('deve detectar subdiretório de sessão em sessions/<id>/, logs/*.md e raiz *.json', async () => {
      const adapter = new HermesAdapter(tmpHermesHome);

      // 1. Subdiretório em sessions/
      const nestedSessionDir = path.join(tmpHermesHome, 'sessions', 'sess-01');
      fs.mkdirSync(nestedSessionDir, { recursive: true });
      const nestedFile = path.join(nestedSessionDir, 'transcript.jsonl');
      fs.writeFileSync(
        nestedFile,
        JSON.stringify({ role: 'assistant', content: `Repo: ${tmpWorkspace}` })
      );
      expect(await adapter.detect(tmpWorkspace)).toBe(true);
      fs.rmSync(nestedSessionDir, { recursive: true, force: true });

      // 2. Arquivo .md em logs/
      const logsDir = path.join(tmpHermesHome, 'logs');
      fs.mkdirSync(logsDir, { recursive: true });
      const logFile = path.join(logsDir, 'hermes-run.md');
      fs.writeFileSync(logFile, `# Hermes Log\nWorkspace: ${tmpWorkspace}\n`);
      expect(await adapter.detect(tmpWorkspace)).toBe(true);
      fs.unlinkSync(logFile);

      // 3. Arquivo .json na raiz de baseDir
      const rootFile = path.join(tmpHermesHome, 'last-session.json');
      fs.writeFileSync(
        rootFile,
        JSON.stringify({
          workspace: tmpWorkspace,
          messages: [{ role: 'user', content: 'Init' }],
        })
      );
      expect(await adapter.detect(tmpWorkspace)).toBe(true);
    });

    it('deve evitar falso-positivo para outro workspace e colisão de prefixo de caminho', async () => {
      const sessionsDir = path.join(tmpHermesHome, 'sessions');
      fs.mkdirSync(sessionsDir, { recursive: true });
      fs.writeFileSync(
        path.join(sessionsDir, 'other.jsonl'),
        JSON.stringify({
          role: 'user',
          content: `Working in ${tmpWorkspace}-other and /tmp/completely-unrelated-repo`,
        })
      );

      const adapter = new HermesAdapter(tmpHermesHome);
      expect(await adapter.detect(tmpWorkspace)).toBe(false);
    });
  });

  describe('Extração de Transcrição e Truncamento (MAX_TRANSCRIPT_CHARS)', () => {
    it('deve extrair a sessão correspondente ao workspace mesmo existindo log mais novo de outro repo', async () => {
      const sessionsDir = path.join(tmpHermesHome, 'sessions');
      fs.mkdirSync(sessionsDir, { recursive: true });

      const targetFile = path.join(sessionsDir, 'target.jsonl');
      fs.writeFileSync(
        targetFile,
        [
          JSON.stringify({ role: 'user', content: `Workspace ${tmpWorkspace}: implement Hermes` }),
          JSON.stringify({ role: 'assistant', content: 'HermesAdapter ready' }),
        ].join('\n')
      );
      const past = new Date(Date.now() - 10_000);
      fs.utimesSync(targetFile, past, past);

      const otherFile = path.join(sessionsDir, 'other-newer.jsonl');
      fs.writeFileSync(
        otherFile,
        JSON.stringify({ role: 'user', content: 'Workspace /other/repo unrelated message' })
      );

      const adapter = new HermesAdapter(tmpHermesHome);
      const extracted = await adapter.extract(tmpWorkspace);

      expect(extracted.sourceAgent).toBe('hermes');
      expect(extracted.rawTranscript).toContain('[USER]:');
      expect(extracted.rawTranscript).toContain('HermesAdapter ready');
      expect(extracted.rawTranscript).not.toContain('unrelated message');
    });

    it('deve extrair mensagens estruturadas de arquivo .json na raiz e de .md em logs/', async () => {
      const rootJson = path.join(tmpHermesHome, 'session.json');
      fs.writeFileSync(
        rootJson,
        JSON.stringify({
          workspacePath: tmpWorkspace,
          messages: [
            { role: 'user', content: 'Analyze auth module' },
            { role: 'assistant', content: 'Auth module verified' },
          ],
        })
      );

      const adapter = new HermesAdapter(tmpHermesHome);
      const jsonExtracted = await adapter.extract(tmpWorkspace);
      expect(jsonExtracted.rawTranscript).toContain('[USER]: Analyze auth module');
      expect(jsonExtracted.rawTranscript).toContain('[ASSISTANT]: Auth module verified');

      fs.unlinkSync(rootJson);

      const logsDir = path.join(tmpHermesHome, 'logs');
      fs.mkdirSync(logsDir, { recursive: true });
      fs.writeFileSync(
        path.join(logsDir, 'session.md'),
        `# Session for ${tmpWorkspace}\nDecision: Keep zero shell interpolation.\n`
      );

      const mdExtracted = await adapter.extract(tmpWorkspace);
      expect(mdExtracted.rawTranscript).toContain('Keep zero shell interpolation.');
    });

    it('deve respeitar readFileTail e truncar saída estritamente em MAX_TRANSCRIPT_CHARS (32.000)', async () => {
      const sessionsDir = path.join(tmpHermesHome, 'sessions');
      fs.mkdirSync(sessionsDir, { recursive: true });

      const bigLines = Array.from({ length: 450 }, (_, i) =>
        JSON.stringify({
          role: i % 2 === 0 ? 'user' : 'assistant',
          content: `Turn ${i} (${tmpWorkspace}): ${'z'.repeat(700)}`,
        })
      ).join('\n');

      const bigFile = path.join(sessionsDir, 'huge.jsonl');
      fs.writeFileSync(bigFile, bigLines);
      expect(fs.statSync(bigFile).size).toBeGreaterThan(256 * 1024);

      const adapter = new HermesAdapter(tmpHermesHome);
      const extracted = await adapter.extract(tmpWorkspace);

      expect(extracted.rawTranscript.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_CHARS);
      expect(extracted.rawTranscript).toContain('Turn 449');
      expect(extracted.rawTranscript).not.toContain('Turn 0 ');
    });

    it('deve retornar fallback descritivo quando não houver sessões disponíveis', async () => {
      const adapter = new HermesAdapter(tmpHermesHome);
      const extracted = await adapter.extract(tmpWorkspace);

      expect(extracted.sourceAgent).toBe('hermes');
      expect(extracted.rawTranscript).toContain('Hermes CLI');
      expect(extracted.rawTranscript).toContain(tmpWorkspace);
    });
  });

  describe('getSpawnConfig & inject (Segurança e Limite <= 150 chars)', () => {
    it('deve retornar comando "hermes", prompt <= 150 chars e env HANDOFF_CONTEXT_FILE sem shell interpolation', () => {
      const adapter = new HermesAdapter(tmpHermesHome);
      const contextFile = path.join(tmpWorkspace, '.handoff_context.md');
      const longDirective = 'A'.repeat(260);

      const config = adapter.getSpawnConfig(tmpWorkspace, contextFile, longDirective);
      expect(config.command).toBe('hermes');
      expect(config.args).toHaveLength(1);
      expect(config.args[0].length).toBeLessThanOrEqual(MAX_INLINE_PROMPT_LENGTH);
      expect(config.args[0]).toContain('.handoff_context.md');
      expect(config.env).toEqual({ HANDOFF_CONTEXT_FILE: contextFile });
    });

    it('deve passar metacaracteres de shell como argumento literal único sem invocar sh/bash', () => {
      const adapter = new HermesAdapter(tmpHermesHome);
      const contextFile = path.join(tmpWorkspace, '.handoff_context.md');
      const payload = 'ok"; rm -rf / # $(whoami) `id` | cat';

      const config = adapter.getSpawnConfig(tmpWorkspace, contextFile, payload);
      expect(config.command).toBe('hermes');
      expect(config.args).toHaveLength(1);
      expect(config.args[0]).toContain(payload);
      expect(config.args[0].length).toBeLessThanOrEqual(MAX_INLINE_PROMPT_LENGTH);
      expect(config.env).toEqual({ HANDOFF_CONTEXT_FILE: contextFile });
    });

    it('deve validar existência do arquivo de contexto em inject()', async () => {
      const adapter = new HermesAdapter(tmpHermesHome);
      const contextFile = path.join(tmpWorkspace, '.handoff_context.md');

      await expect(adapter.inject(tmpWorkspace, contextFile)).rejects.toThrow();

      fs.writeFileSync(contextFile, '# Context');
      await expect(adapter.inject(tmpWorkspace, contextFile)).resolves.toBeUndefined();
    });
  });

  describe('AdapterFactory', () => {
    it('deve registrar hermes como adaptador padrão e resolver via getAdapter()', () => {
      const factory = new AdapterFactory();
      const list = factory.listAdapters();

      expect(list.some((a) => a.agentName === 'hermes')).toBe(true);
      const resolved = factory.getAdapter('hermes');
      expect(resolved).toBeInstanceOf(HermesAdapter);
      expect(resolved.displayName).toBe('Hermes CLI');
    });

    it('deve autodetectar hermes antes de generic quando houver sessão correspondente ao workspace', async () => {
      const sessionsDir = path.join(tmpHermesHome, 'sessions');
      fs.mkdirSync(sessionsDir, { recursive: true });
      fs.writeFileSync(
        path.join(sessionsDir, 'active.jsonl'),
        JSON.stringify({ role: 'user', content: `Active in ${tmpWorkspace}` })
      );

      const factory = new AdapterFactory();
      factory.register(new HermesAdapter(tmpHermesHome));

      const detected = await factory.autoDetectSource(tmpWorkspace);
      expect(detected.agentName).toBe('hermes');
    });

    it('deve fazer fallback para generic quando nenhum adaptador detectar o workspace', async () => {
      const factory = new AdapterFactory();
      factory.register(new HermesAdapter(tmpHermesHome));

      const detected = await factory.autoDetectSource(tmpWorkspace);
      expect(detected.agentName).toBe('generic');
    });
  });
});
