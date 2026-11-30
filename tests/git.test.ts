import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { GitService } from '../src/core/git.js';
import type { HandoffSession } from '../src/types/session.js';

describe('GitService (Lacuna 3 & Hardening)', () => {
  it('deve validar consistência quando a branch não divergir', async () => {
    const gitService = new GitService();
    const mockSession: HandoffSession = {
      schema_version: '1.1.0',
      session_id: 's1',
      timestamp: new Date().toISOString(),
      workspace_path: process.cwd(),
      source_agent: 'claude',
      target_agent: 'agy',
      git: {
        branch: 'main',
        commit_sha: 'abc1234',
        is_dirty: false,
        uncommitted_files: [],
      },
      nodes: [],
      edges: [],
    };

    const res = await gitService.validateBranchConsistency(process.cwd(), mockSession);
    expect(res).toBeDefined();
    expect(typeof res.isConsistent).toBe('boolean');
  });

  it('deve alertar divergência caso a branch do snapshot seja diferente', async () => {
    const gitService = new GitService();
    const current = await gitService.getContext(process.cwd());

    const mockSession: HandoffSession = {
      schema_version: '1.1.0',
      session_id: 's1',
      timestamp: new Date().toISOString(),
      workspace_path: process.cwd(),
      source_agent: 'claude',
      target_agent: 'agy',
      git: {
        branch: 'branch-antiga-divergente-xyz',
        commit_sha: 'abc1234',
        is_dirty: false,
        uncommitted_files: [],
      },
      nodes: [],
      edges: [],
    };

    if (current.branch !== 'non-git' && current.branch !== 'unknown') {
      const res = await gitService.validateBranchConsistency(process.cwd(), mockSession);
      expect(res.hasBranchChanged).toBe(true);
      expect(res.warningMessage).toContain('Atenção');
    }
  });

  it('regressão: não deve cortar o primeiro caractere de arquivos modificados na working tree (status --porcelain " M src/arquivo.ts")', async () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-git-porcelain-'));
    try {
      execSync('git init -b main', { cwd: tmpRepo, stdio: 'ignore' });
      execSync('git config user.email "test@gch.local"', { cwd: tmpRepo, stdio: 'ignore' });
      execSync('git config user.name "GCH Test"', { cwd: tmpRepo, stdio: 'ignore' });

      fs.mkdirSync(path.join(tmpRepo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(tmpRepo, 'src', 'arquivo.ts'), 'export const v = 1;\n');
      execSync('git add . && git commit -m "init"', { cwd: tmpRepo, stdio: 'ignore' });

      // Modifica somente na working tree (gera saída porcelain com espaço inicial: " M src/arquivo.ts")
      fs.writeFileSync(path.join(tmpRepo, 'src', 'arquivo.ts'), 'export const v = 2;\n');

      const gitService = new GitService();
      const ctx = await gitService.getContext(tmpRepo);

      expect(ctx.is_dirty).toBe(true);
      expect(ctx.uncommitted_files).toContain('src/arquivo.ts');
      expect(ctx.uncommitted_files).not.toContain('rc/arquivo.ts');
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('deve excluir .handoff_context.md e .handoff/ no .git/info/exclude sem duplicação mantendo git status limpo', async () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-git-exclude-'));
    try {
      execSync('git init -b main', { cwd: tmpRepo, stdio: 'ignore' });
      execSync('git config user.email "test@gch.local"', { cwd: tmpRepo, stdio: 'ignore' });
      execSync('git config user.name "GCH Test"', { cwd: tmpRepo, stdio: 'ignore' });
      fs.writeFileSync(path.join(tmpRepo, 'README.md'), '# test\n');
      execSync('git add . && git commit -m "init"', { cwd: tmpRepo, stdio: 'ignore' });

      const gitService = new GitService();
      await gitService.excludeArtifact(tmpRepo, ['.handoff_context.md', '.handoff/']);
      await gitService.excludeArtifact(tmpRepo, ['.handoff_context.md', '.handoff/']);

      const excludeContent = fs.readFileSync(path.join(tmpRepo, '.git', 'info', 'exclude'), 'utf8');
      const contextOccurrences = excludeContent
        .split('\n')
        .filter((l) => l.trim() === '.handoff_context.md').length;
      const dirOccurrences = excludeContent
        .split('\n')
        .filter((l) => l.trim() === '.handoff/').length;

      expect(contextOccurrences).toBe(1);
      expect(dirOccurrences).toBe(1);

      fs.writeFileSync(path.join(tmpRepo, '.handoff_context.md'), '# payload');
      fs.mkdirSync(path.join(tmpRepo, '.handoff', 'sessions'), { recursive: true });
      fs.writeFileSync(path.join(tmpRepo, '.handoff', 'sessions', 'latest.json'), '{}');

      const ctx = await gitService.getContext(tmpRepo);
      expect(ctx.uncommitted_files).toEqual([]);
      expect(ctx.is_dirty).toBe(false);
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('deve excluir os artefatos também em git worktree, onde .git é arquivo', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-git-worktree-'));
    const mainRepo = path.join(tmpRoot, 'main');
    const worktree = path.join(tmpRoot, 'wt');
    try {
      fs.mkdirSync(mainRepo);
      execSync('git init -b main', { cwd: mainRepo, stdio: 'ignore' });
      execSync('git config user.email "test@gch.local"', { cwd: mainRepo, stdio: 'ignore' });
      execSync('git config user.name "GCH Test"', { cwd: mainRepo, stdio: 'ignore' });
      fs.writeFileSync(path.join(mainRepo, 'README.md'), '# test\n');
      execSync('git add . && git commit -m "init"', { cwd: mainRepo, stdio: 'ignore' });
      execSync(`git worktree add -b feat "${worktree}"`, { cwd: mainRepo, stdio: 'ignore' });
      expect(fs.statSync(path.join(worktree, '.git')).isFile()).toBe(true);

      await new GitService().excludeArtifact(worktree, ['.handoff_context.md', '.handoff/']);

      fs.writeFileSync(path.join(worktree, '.handoff_context.md'), '# payload');
      fs.mkdirSync(path.join(worktree, '.handoff', 'sessions'), { recursive: true });
      fs.writeFileSync(path.join(worktree, '.handoff', 'sessions', 'latest.json'), '{}');

      const status = execSync('git status --porcelain', { cwd: worktree, encoding: 'utf8' });
      expect(status).toBe('');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
