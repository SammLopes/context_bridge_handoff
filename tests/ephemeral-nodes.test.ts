import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { GitHeuristicFallback } from '../src/core/compression/fallback.heuristic.js';
import { MergeEngine } from '../src/core/compression/merge.engine.js';
import { SemanticCompressionEngine } from '../src/core/compression/compression.engine.js';
import { ProviderFactory } from '../src/core/compression/provider.factory.js';
import { LayeredCredentialProvider } from '../src/security/credentials.provider.js';
import { HandoffSessionSchema, type HandoffSession } from '../src/types/session.js';
import type { LLMProvider } from '../src/core/compression/provider.interface.js';

describe('Nós do fallback tirados da conversa valem só para o ciclo atual', () => {
  let ws: string;

  beforeEach(() => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-ephemeral-'));
    execSync('git init -b main', { cwd: ws, stdio: 'ignore' });
    execSync('git config user.email "test@gch.local"', { cwd: ws, stdio: 'ignore' });
    execSync('git config user.name "GCH Test"', { cwd: ws, stdio: 'ignore' });
    fs.mkdirSync(path.join(ws, 'src'));
    fs.writeFileSync(path.join(ws, 'src', 'a.ts'), 'export {}\n');
    fs.writeFileSync(path.join(ws, 'src', 'b.ts'), 'export {}\n');
    execSync('git add . && git commit -m "init"', { cwd: ws, stdio: 'ignore' });
  });

  afterEach(() => {
    fs.rmSync(ws, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const fallback = () => new GitHeuristicFallback();
  const ids = (s: HandoffSession) => s.nodes.map((n) => n.id).sort();

  it('dois fallbacks seguidos: o que saiu da conversa some, o que continua fica', async () => {
    const first = await fallback().execute(
      ws,
      'claude',
      'opencode',
      '[USER]: pedido 1\n[ASSISTANT]: li src/a.ts\n[TOOL]: TypeError: velho'
    );
    const second = await fallback().execute(
      ws,
      'opencode',
      'claude',
      '[USER]: pedido 2\n[ASSISTANT]: li src/b.ts\n[TOOL]: RangeError: novo'
    );

    const merged = new MergeEngine().reconcileGraph(first, second);

    const errors = merged.nodes.filter((n) => n.type === 'ErrorNode').map((n) => n.label);
    expect(errors).toEqual(['RangeError']);
    const read = merged.nodes.filter((n) => n.type === 'FileNode' && n.status === 'read').map((n) => n.label);
    expect(read).toEqual(['src/b.ts']);
    expect(merged.nodes.find((n) => n.id === 'goal-last-user-request')!.content_summary).toBe('pedido 2');
    expect(merged.edges.every((e) => merged.nodes.some((n) => n.id === e.source))).toBe(true);

    const again = new MergeEngine().reconcileGraph(merged, second);
    expect(ids(again)).toEqual(ids(merged));
  });

  it('o arquivo que o LLM registrou continua permanente quando a conversa o cita de novo', async () => {
    const llm: HandoffSession = {
      schema_version: '1.1.0',
      session_id: 'llm-1',
      timestamp: '2026-11-30T10:00:00.000Z',
      workspace_path: ws,
      source_agent: 'claude',
      target_agent: 'opencode',
      nodes: [
        {
          id: 'file-llm-a',
          type: 'FileNode',
          label: 'src/a.ts',
          content_summary: 'Resumo rico do LLM',
          status: 'read',
          file_path: 'src/a.ts',
          created_at: '2026-11-30T10:00:00.000Z',
          updated_at: '2026-11-30T10:00:00.000Z',
        },
      ],
      edges: [],
    };
    const cites = await fallback().execute(ws, 'opencode', 'claude', '[USER]: veja src/a.ts');
    const merged = new MergeEngine().reconcileGraph(llm, cites);

    const fileA = merged.nodes.find((n) => n.type === 'FileNode' && n.file_path === 'src/a.ts')!;
    expect(fileA.id).toBe('file-llm-a');
    expect(fileA.origin).toBeUndefined();

    const empty = await fallback().execute(ws, 'claude', 'opencode', '[USER]: outra coisa');
    const later = new MergeEngine().reconcileGraph(merged, empty);
    expect(later.nodes.some((n) => n.id === 'file-llm-a')).toBe(true);
  });

  it('a marca sobrevive à gravação e leitura do latest.json', async () => {
    const session = await fallback().execute(ws, 'claude', 'opencode', '[USER]: ler src/a.ts\n[TOOL]: Error: x');
    const roundTrip = HandoffSessionSchema.parse(JSON.parse(JSON.stringify(session)));
    const marked = roundTrip.nodes.filter((n) => n.origin === 'transcript_rules').map((n) => n.type).sort();
    expect(marked).toEqual(['ErrorNode', 'FileNode', 'GoalNode']);
    expect(roundTrip.nodes.find((n) => n.id === 'concept-fallback-offline')!.origin).toBeUndefined();
  });

  it('o LLM recebe a sessão anterior sem os nós marcados', async () => {
    const previous = await fallback().execute(ws, 'claude', 'opencode', '[USER]: ler src/a.ts\n[TOOL]: Error: x');
    const merge = vi.fn().mockImplementation(async (input) => input.previousSession);
    const provider: LLMProvider = { providerName: 'mock', defaultModel: 'm', compress: vi.fn(), merge };
    const engine = new SemanticCompressionEngine(new ProviderFactory(), new LayeredCredentialProvider(), fallback());
    vi.spyOn(engine, 'resolveActiveProvider').mockResolvedValue(provider);

    await engine.merge({
      previousSession: previous,
      rawTranscript: '[USER]: oi',
      workspacePath: ws,
      sourceAgent: 'opencode',
      targetAgent: 'claude',
      systemPrompt: 's',
    });

    const sent: HandoffSession = merge.mock.calls[0][0].previousSession;
    expect(sent.nodes.some((n) => n.origin)).toBe(false);
    expect(sent.nodes.some((n) => n.id === 'concept-fallback-offline')).toBe(true);
    expect(sent.edges.every((e) => sent.nodes.some((n) => n.id === e.source) && sent.nodes.some((n) => n.id === e.target))).toBe(true);
  });
});
