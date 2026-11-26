import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { HandoffEngine } from '../src/core/engine.js';
import { AdapterFactory } from '../src/adapters/adapter.factory.js';
import { GitService } from '../src/core/git.js';
import { SemanticCompressionEngine } from '../src/core/compression/compression.engine.js';
import { SessionStore } from '../src/core/storage/session.store.js';
import { HydrationEngine } from '../src/core/hydration/hydration.engine.js';
import { ProcessSupervisor } from '../src/core/execution/supervisor.js';

describe('Fase 6: Teste End-to-End (E2E) de Ciclo Completo (A ➔ B ➔ A)', () => {
  let tmpWorkspace: string;
  let engine: HandoffEngine;

  beforeEach(() => {
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-e2e-ws-'));

    // Inicializar repositório Git real para o teste E2E
    execSync('git init -b main', { cwd: tmpWorkspace });
    execSync('git config user.email "test@gch.local"', { cwd: tmpWorkspace });
    execSync('git config user.name "GCH Test"', { cwd: tmpWorkspace });

    fs.writeFileSync(path.join(tmpWorkspace, 'README.md'), '# Test E2E Project\n');
    execSync('git add . && git commit -m "initial commit"', { cwd: tmpWorkspace });

    const adapterFactory = new AdapterFactory();
    const gitService = new GitService();
    const compressionEngine = new SemanticCompressionEngine();
    const sessionStore = new SessionStore();
    const hydrationEngine = new HydrationEngine();
    const supervisor = new ProcessSupervisor();

    engine = new HandoffEngine(
      adapterFactory,
      gitService,
      compressionEngine,
      sessionStore,
      hydrationEngine,
      supervisor
    );
  });

  afterEach(() => {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  });

  it('deve executar o ciclo completo de transição A ➔ B e reconciliação B ➔ A isolando artefatos do Git', async () => {
    // 1. Simular trabalho do Agente A (modifica arquivo)
    fs.appendFileSync(path.join(tmpWorkspace, 'README.md'), '\nFeature implementada pelo Agente A.\n');

    // 2. Transição 1: Agente A (generic) ➔ Agente B (generic)
    const handoff1 = await engine.executeHandoff(
      {
        workspacePath: tmpWorkspace,
        targetAgent: 'generic',
        sourceAgent: 'generic',
        userPrompt: 'Agente B: Por favor, crie o arquivo de testes.',
      },
      false
    );

    expect(handoff1.session).toBeDefined();
    expect(handoff1.hydration.contextFilePath).toContain('.handoff_context.md');
    expect(fs.existsSync(handoff1.hydration.contextFilePath)).toBe(true);

    // Verifica que .handoff_context.md e .handoff/ foram isolados no .git/info/exclude
    const gitStatusAfter1 = execSync('git status --porcelain', {
      cwd: tmpWorkspace,
      encoding: 'utf8',
    });
    expect(gitStatusAfter1).not.toContain('.handoff_context.md');
    expect(gitStatusAfter1).not.toContain('.handoff/');

    const context1 = fs.readFileSync(handoff1.hydration.contextFilePath, 'utf8');
    expect(context1).toContain('Agente B: Por favor, crie o arquivo de testes.');

    // 3. Simular trabalho do Agente B (cria arquivo de teste)
    fs.writeFileSync(path.join(tmpWorkspace, 'test.spec.ts'), '// Test file by Agent B\n');

    // 4. Transição 2 (Loop Reverso): Agente B (generic) ➔ Agente A (generic)
    const handoff2 = await engine.executeHandoff(
      {
        workspacePath: tmpWorkspace,
        targetAgent: 'generic',
        sourceAgent: 'generic',
        userPrompt: 'Agente A: Testes concluídos, faça o commit final.',
      },
      false
    );

    expect(handoff2.session).toBeDefined();
    const context2 = fs.readFileSync(handoff2.hydration.contextFilePath, 'utf8');
    expect(context2).toContain('Agente A: Testes concluídos, faça o commit final.');

    // Verificar se latest.json foi atualizado e limpo adequadamente
    const latest = await engine.getLatestGraph(tmpWorkspace);
    expect(latest).not.toBeNull();
    expect(latest?.workspace_path).toBe(tmpWorkspace);

    // Limpeza efêmera preserva latest.json
    await engine.cleanTransient(tmpWorkspace);
    expect(fs.existsSync(path.join(tmpWorkspace, '.handoff_context.md'))).toBe(false);
    expect(await engine.getLatestGraph(tmpWorkspace)).not.toBeNull();

    // Limpeza total remove latest.json
    await engine.clearSession(tmpWorkspace);
    expect(await engine.getLatestGraph(tmpWorkspace)).toBeNull();
  });
});
