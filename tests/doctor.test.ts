import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { runDoctor } from '../src/core/doctor.js';
import { HandoffMCPServer } from '../src/mcp/server.js';

describe('C6: handoff doctor / check_setup', () => {
  let tmp: string;
  let binDir: string;
  const originalGemini = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-doctor-'));
    binDir = path.join(tmp, 'bin');
    fs.mkdirSync(binDir);
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    if (originalGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGemini;
  });

  const ollamaDown = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
  const check = (report: Awaited<ReturnType<typeof runDoctor>>, name: string) =>
    report.checks.find((c) => c.name === name)!;

  it('acha os binários dos agentes no PATH informado', async () => {
    fs.writeFileSync(path.join(binDir, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
    fs.writeFileSync(path.join(binDir, 'agy'), 'sem permissão de execução', { mode: 0o644 });

    const report = await runDoctor(tmp, { pathEnv: binDir, fetch: ollamaDown });

    expect(check(report, 'agente claude').ok).toBe(true);
    expect(check(report, 'agente agy').ok).toBe(false);
    expect(check(report, 'agente claude').required).toBe(false);
  });

  it('informa que a chave existe sem nunca devolver o valor', async () => {
    process.env.GEMINI_API_KEY = 'segredo-que-nao-pode-vazar';

    const report = await runDoctor(tmp, { pathEnv: binDir, fetch: ollamaDown });

    expect(check(report, 'chave gemini').ok).toBe(true);
    expect(JSON.stringify(report)).not.toContain('segredo-que-nao-pode-vazar');
  });

  it('confere o ollama de verdade: fora do ar vira aviso, não bloqueio', async () => {
    const report = await runDoctor(tmp, { pathEnv: binDir, fetch: ollamaDown });
    const ollama = check(report, 'ollama');
    expect(ollama.ok).toBe(false);
    expect(ollama.required).toBe(false);
    expect(ollama.detail).toContain('ECONNREFUSED');
  });

  it('ollama no ar diz se o modelo padrão está baixado', async () => {
    const up = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ models: [{ name: 'llama3:8b' }] }) });
    const report = await runDoctor(tmp, { pathEnv: binDir, fetch: up as any });
    expect(check(report, 'ollama').ok).toBe(false);
    expect(check(report, 'ollama').detail).toContain('ollama pull qwen2.5-coder:7b');
  });

  it('workspace fora de repositório git é aviso; Node e git são obrigatórios', async () => {
    const report = await runDoctor(tmp, { pathEnv: binDir, fetch: ollamaDown });
    expect(check(report, 'repositório git').ok).toBe(false);
    expect(check(report, 'repositório git').required).toBe(false);
    expect(check(report, 'node >= 22').required).toBe(true);
    expect(check(report, 'git').required).toBe(true);
    expect(report.ok).toBe(true);

    execSync('git init -q', { cwd: tmp });
    const inRepo = await runDoctor(tmp, { pathEnv: binDir, fetch: ollamaDown });
    expect(check(inRepo, 'repositório git').ok).toBe(true);
  });

  it('a tool MCP check_setup devolve o mesmo relatório', async () => {
    const registered = (new HandoffMCPServer().getServer() as any)._registeredTools;
    expect(registered['check_setup']).toBeDefined();

    const res = await registered['check_setup'].handler({ workspacePath: tmp }, {});
    const payload = JSON.parse(res.content[0].text);
    expect(typeof payload.ok).toBe('boolean');
    expect(payload.checks.some((c: any) => c.name === 'node >= 22')).toBe(true);
  });
});
