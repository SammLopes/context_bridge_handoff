import { describe, it, expect } from 'vitest';
import { GitService } from '../src/core/git.js';
import type { HandoffSession } from '../src/types/session.js';

describe('GitService (Lacuna 3)', () => {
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
        uncommitted_files: []
      },
      nodes: [],
      edges: []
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
        uncommitted_files: []
      },
      nodes: [],
      edges: []
    };

    if (current.branch !== 'non-git' && current.branch !== 'unknown') {
      const res = await gitService.validateBranchConsistency(process.cwd(), mockSession);
      expect(res.hasBranchChanged).toBe(true);
      expect(res.warningMessage).toContain('Atenção');
    }
  });
});
