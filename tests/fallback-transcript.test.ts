import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import {
  cleanTranscript,
  lastUserRequest,
  citedPaths,
  errorHits,
} from '../src/core/compression/transcript-rules.js';
import { GitHeuristicFallback } from '../src/core/compression/fallback.heuristic.js';
import { MergeEngine } from '../src/core/compression/merge.engine.js';
import { HydrationEngine } from '../src/core/hydration/hydration.engine.js';
import { TokenBudgetManager } from '../src/core/hydration/budget.js';
import { HandoffSessionSchema, type HandoffSession } from '../src/types/session.js';

describe('C5: fallback com grafo mínimo por regras + trecho literal', () => {
  let ws: string;

  beforeEach(() => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-c5-'));
    execSync('git init -b main', { cwd: ws, stdio: 'ignore' });
    execSync('git config user.email "test@gch.local"', { cwd: ws, stdio: 'ignore' });
    execSync('git config user.name "GCH Test"', { cwd: ws, stdio: 'ignore' });
    fs.mkdirSync(path.join(ws, 'src'));
    fs.mkdirSync(path.join(ws, 'tests'));
    fs.writeFileSync(path.join(ws, 'src', 'app.ts'), 'export {}\n');
    fs.writeFileSync(path.join(ws, 'tests', 'app.test.ts'), 'export {}\n');
    fs.writeFileSync(path.join(ws, 'src', 'util.ts'), 'export {}\n');
    execSync('git add . && git commit -m "init"', { cwd: ws, stdio: 'ignore' });
  });

  afterEach(() => {
    fs.rmSync(ws, { recursive: true, force: true });
  });

  describe('regras do texto', () => {
    it('encurta saída longa (mais de 40 linhas) para as 20 primeiras e as 20 últimas', () => {
      const tool = Array.from({ length: 100 }, (_, i) => `linha ${i}`).join('\n');
      const cleaned = cleanTranscript(`[USER]: rode os testes\n[TOOL]: ${tool}`);
      expect(cleaned).toContain('linha 19');
      expect(cleaned).not.toContain('linha 20\n');
      expect(cleaned).toContain('linha 80');
      expect(cleaned).toContain('saída de 100 linhas encurtada');
    });

    it('não encurta a mensagem do usuário, mesmo longa', () => {
      const longUser = Array.from({ length: 60 }, (_, i) => `pedido ${i}`).join('\n');
      expect(cleanTranscript(`[USER]: ${longUser}`)).toContain('pedido 30');
    });

    it('mostra uma vez só o bloco repetido, na posição mais recente', () => {
      const cleaned = cleanTranscript('[TOOL]: mesmo bloco\n[ASSISTANT]: meio\n[TOOL]: mesmo bloco');
      expect(cleaned.match(/mesmo bloco/g)).toHaveLength(1);
      expect(cleaned.indexOf('meio')).toBeLessThan(cleaned.indexOf('mesmo bloco'));
    });

    it('pega a última mensagem do usuário', () => {
      expect(lastUserRequest('[USER]: primeiro\n[ASSISTANT]: ok\n[USER]: corrigir o adapter\ncom teste')).toBe(
        'corrigir o adapter\ncom teste'
      );
      expect(lastUserRequest('[ASSISTANT]: sem usuário')).toBeUndefined();
    });

    it('conta só caminhos citados que existem no workspace, relativos ou absolutos', () => {
      const text = `veja src/app.ts:12 e ${path.join(ws, 'src', 'app.ts')} e tests/app.test.ts; nao/existe.ts; ../fora.ts`;
      const cited = citedPaths(text, ws);
      expect(cited.get('src/app.ts')).toBe(2);
      expect(cited.get('tests/app.test.ts')).toBe(1);
      expect(cited.has('nao/existe.ts')).toBe(false);
      expect(cited.size).toBe(2);
    });

    it('só conta como erro a linha que começa com o erro, não a prosa que o menciona', () => {
      const prose = [
        '[ASSISTANT]: 4. **O motivo do fallback ficou vago:** aparece `fetch failed`, sem dizer o host.',
        '- Teste: um `fetch` simulado que rejeita com `TypeError(\'fetch failed\')` produz a mensagem.',
        '- **AssertionError** (active): resumo de um erro antigo',
      ].join('\n');
      expect(errorHits(prose, ws)).toEqual([]);

      const real = errorHits('[TOOL]: FAIL tests/app.test.ts > caso\nError: boom', ws);
      expect(real.map((h) => h.label)).toEqual(['FAIL', 'Error']);
    });

    it('acha até 5 erros, com id estável e o local citado na própria linha ou nas 3 seguintes', () => {
      const text = [
        '[TOOL]: AssertionError: expected 138 to be greater than 1000',
        '  ❯ tests/app.test.ts:68',
        ...Array.from({ length: 6 }, (_, i) => `TypeError: erro ${i}`),
      ].join('\n');
      const hits = errorHits(text, ws);
      expect(hits).toHaveLength(5);
      expect(hits.map((h) => h.line)).not.toContain('AssertionError: expected 138 to be greater than 1000');

      const one = errorHits('[TOOL]: AssertionError: expected 138 to be greater than 1000\n  ❯ tests/app.test.ts:68', ws);
      expect(one[0]).toMatchObject({ label: 'AssertionError', location: 'tests/app.test.ts:68', file: 'tests/app.test.ts' });
      expect(one[0].id).toMatch(/^error-[0-9a-f]{8}$/);
      expect(errorHits('AssertionError: expected 138 to be greater than 1000', ws)[0].id).toBe(one[0].id);
    });
  });

  describe('GitHeuristicFallback com transcript', () => {
    const transcript = [
      '[USER]: corrigir o app e criar teste',
      '[ASSISTANT]: Decidi não mexer no util; vou olhar src/util.ts só para ler.',
      '[TOOL]: AssertionError: expected 1 to be 2',
      '  ❯ tests/app.test.ts:5',
    ].join('\n');

    it('monta meta, arquivos, erro, arestas e o trecho literal, válido no schema', async () => {
      fs.writeFileSync(path.join(ws, 'src', 'app.ts'), 'export const x = 1\n');
      fs.writeFileSync(path.join(ws, 'tests', 'app.test.ts'), 'export const y = 1\n');

      const session = await new GitHeuristicFallback().execute(ws, 'claude', 'agy', transcript);
      const parsed = HandoffSessionSchema.parse(session);

      const goal = parsed.nodes.find((n) => n.id === 'goal-last-user-request');
      expect(goal).toMatchObject({ type: 'GoalNode', status: 'in_progress', priority: 'high' });
      expect(goal!.content_summary).toContain('corrigir o app');

      const read = parsed.nodes.find((n) => n.type === 'FileNode' && n.file_path === 'src/util.ts');
      expect(read).toMatchObject({ status: 'read' });
      const modified = parsed.nodes.find((n) => n.type === 'FileNode' && n.file_path === 'tests/app.test.ts');
      expect(modified).toMatchObject({ status: 'modified' });
      expect(modified!.content_summary).toContain('citado 1x');

      const error = parsed.nodes.find((n) => n.type === 'ErrorNode');
      expect(error).toMatchObject({ label: 'AssertionError', stack_trace_snippet: 'tests/app.test.ts:5' });

      const rel = parsed.edges.map((e) => `${e.source}|${e.relation}|${e.target}`);
      expect(rel).toContain(`goal-last-user-request|REQUIRES_MODIFICATION|${modified!.id}`);
      expect(rel).toContain(`goal-last-user-request|REQUIRES_MODIFICATION|file-src_app_ts`);
      expect(rel).toContain(`${error!.id}|AFFECTED|${modified!.id}`);
      expect(rel.some((r) => r.endsWith(`|${read!.id}`))).toBe(false);

      expect(parsed.transcript_tail).toContain('Decidi não mexer no util');
    });

    it('sem transcript, continua como antes (só git), sem trecho literal', async () => {
      const session = await new GitHeuristicFallback().execute(ws, 'claude', 'agy');
      expect(session.transcript_tail).toBeUndefined();
      expect(session.nodes.some((n) => n.type === 'GoalNode')).toBe(false);
    });

    it('o merge troca o trecho literal pelo novo, sem acumular', async () => {
      const previous = await new GitHeuristicFallback().execute(ws, 'claude', 'agy', '[USER]: pedido antigo');
      const next = await new GitHeuristicFallback().execute(ws, 'agy', 'claude', '[USER]: pedido novo');
      const merged = new MergeEngine().reconcileGraph(previous, next);
      expect(merged.transcript_tail).toContain('pedido novo');
      expect(merged.transcript_tail).not.toContain('pedido antigo');

      const withoutTail = new MergeEngine().reconcileGraph(previous, { ...next, transcript_tail: undefined });
      expect(withoutTail.transcript_tail).toBeUndefined();
    });
  });

  describe('HydrationEngine com trecho literal', () => {
    const base: HandoffSession = {
      schema_version: '1.1.0',
      session_id: 'fallback-123',
      timestamp: '2026-11-30T15:02:11Z',
      workspace_path: '/ws',
      source_agent: 'claude',
      target_agent: 'agy',
      nodes: [],
      edges: [],
      transcript_tail: '[USER]: começo da conversa\n[ASSISTANT]: fim da conversa',
    };

    it('avisa o modo fallback no cabeçalho e põe o trecho literal por último', () => {
      const { markdown } = new HydrationEngine().buildContextMarkdown(base);
      expect(markdown).toContain('Modo fallback');
      const section = markdown.indexOf('## 📜 Trecho Recente da Conversa (literal, limpo)');
      expect(section).toBeGreaterThan(0);
      expect(markdown.slice(section)).toContain('fim da conversa');
      expect(markdown.trimEnd().endsWith('fim da conversa')).toBe(true);
    });

    it('mostra o local do erro quando houver', () => {
      const { markdown } = new HydrationEngine().buildContextMarkdown({
        ...base,
        nodes: [
          {
            id: 'error-1',
            type: 'ErrorNode',
            label: 'AssertionError',
            content_summary: 'falhou',
            status: 'active',
            stack_trace_snippet: 'tests/app.test.ts:68',
            created_at: base.timestamp,
            updated_at: base.timestamp,
          },
        ],
      });
      expect(markdown).toContain('  - *Local:* `tests/app.test.ts:68`');
    });

    it('sem fallback não mostra aviso nem seção', () => {
      const { markdown } = new HydrationEngine().buildContextMarkdown({
        ...base,
        session_id: 'llm-1',
        transcript_tail: undefined,
      });
      expect(markdown).not.toContain('Modo fallback');
      expect(markdown).not.toContain('Trecho Recente');
    });

    it('com orçamento apertado corta o trecho pelo começo, mantendo o fim', () => {
      const tail = `[USER]: ${'a'.repeat(4000)} FIM-DA-CONVERSA`;
      const { markdown } = new HydrationEngine(new TokenBudgetManager(500)).buildContextMarkdown({
        ...base,
        transcript_tail: tail,
      });
      expect(markdown).toContain('FIM-DA-CONVERSA');
      expect(markdown).toContain('início cortado');
      expect(new TokenBudgetManager().estimateTokens(markdown)).toBeLessThanOrEqual(500);
    });
  });
});
