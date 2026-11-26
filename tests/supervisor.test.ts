import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ProcessSupervisor } from '../src/core/execution/supervisor.js';
import type { HandoffSession } from '../src/types/session.js';

describe('Hardening: ProcessSupervisor (Ciclo de Vida, Sinais e Limpeza Atômica)', () => {
  let tmpWorkspace: string;
  let supervisor: ProcessSupervisor;

  const sampleSession: HandoffSession = {
    schema_version: '1.1.0',
    session_id: 'sup-test-001',
    timestamp: '2026-11-24T12:00:00.000Z',
    workspace_path: '/tmp/ws',
    source_agent: 'claude',
    target_agent: 'agy',
    nodes: [],
    edges: [],
  };

  beforeEach(() => {
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-supervisor-test-'));
    supervisor = new ProcessSupervisor();
  });

  afterEach(() => {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  });

  it('deve remover .handoff_context.md e acionar onSessionExit exatamente uma vez no encerramento normal (exit 0)', async () => {
    const contextFile = path.join(tmpWorkspace, '.handoff_context.md');
    fs.writeFileSync(contextFile, '# Contexto temporário');

    const child = spawn(process.execPath, ['-e', 'process.exit(0)'], {
      cwd: tmpWorkspace,
      stdio: 'ignore',
    });

    const onExitSpy = vi.fn();
    const exitCode = await supervisor.supervise({
      childProcess: child,
      workspacePath: tmpWorkspace,
      session: sampleSession,
      onSessionExit: onExitSpy,
      exitOnSignal: false,
    });

    expect(exitCode).toBe(0);
    expect(fs.existsSync(contextFile)).toBe(false);
    expect(onExitSpy).toHaveBeenCalledTimes(1);
    expect(onExitSpy).toHaveBeenCalledWith(0, null);
  });

  it('deve evitar dupla finalização quando eventos error e close/exit disparam juntos', async () => {
    const contextFile = path.join(tmpWorkspace, '.handoff_context.md');
    fs.writeFileSync(contextFile, '# Contexto temporário');

    const fakeChild = new EventEmitter() as unknown as ChildProcess;
    const onExitSpy = vi.fn();

    const promise = supervisor.supervise({
      childProcess: fakeChild,
      workspacePath: tmpWorkspace,
      session: sampleSession,
      onSessionExit: onExitSpy,
      exitOnSignal: false,
    });

    fakeChild.emit('error', new Error('ENOENT'));
    fakeChild.emit('exit', 1, null);
    fakeChild.emit('close', 1, null);

    const code = await promise;
    expect(code).toBe(1);
    expect(fs.existsSync(contextFile)).toBe(false);
    expect(onExitSpy).toHaveBeenCalledTimes(1);
  });

  it('deve encaminhar SIGTERM ao processo filho e limpar artefato ao receber SIGINT', async () => {
    const contextFile = path.join(tmpWorkspace, '.handoff_context.md');
    fs.writeFileSync(contextFile, '# Contexto sensível');

    const fakeChild = new EventEmitter() as unknown as ChildProcess & {
      kill: ReturnType<typeof vi.fn>;
      killed: boolean;
      exitCode: number | null;
    };
    fakeChild.killed = false;
    fakeChild.exitCode = null;
    fakeChild.kill = vi.fn().mockReturnValue(true);

    const onExitSpy = vi.fn();

    const promise = supervisor.supervise({
      childProcess: fakeChild,
      workspacePath: tmpWorkspace,
      session: sampleSession,
      onSessionExit: onExitSpy,
      exitOnSignal: false,
    });

    process.emit('SIGINT');
    const code = await promise;

    expect(fakeChild.kill).toHaveBeenCalledWith('SIGTERM');
    expect(fs.existsSync(contextFile)).toBe(false);
    expect(onExitSpy).toHaveBeenCalledTimes(1);
    expect(code).toBe(1);
  });
});
