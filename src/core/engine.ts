import { spawn, type ChildProcess } from 'node:child_process';
import type { HandoffSession } from '../types/session.js';
import type { UserNode } from '../types/nodes.js';
import { AdapterFactory } from '../adapters/adapter.factory.js';
import { GitService, type BranchValidationResult } from './git.js';
import { SemanticCompressionEngine } from './compression/compression.engine.js';
import { SessionStore } from './storage/session.store.js';
import { HydrationEngine, type HydrationResult } from './hydration/hydration.engine.js';
import { ProcessSupervisor } from './execution/supervisor.js';

export interface HandoffOptions {
  workspacePath: string;
  targetAgent: string;
  sourceAgent?: string;
  userPrompt?: string;
  strictGit?: boolean;
  onChildExit?: (code: number | null, signal: NodeJS.Signals | null) => Promise<void> | void;
}

export interface HandoffExecutionResult {
  session: HandoffSession;
  branchValidation: BranchValidationResult;
  hydration: HydrationResult;
  childProcess?: ChildProcess;
  supervisorPromise?: Promise<number>;
}

export class HandoffEngine {
  constructor(
    private readonly adapterFactory: AdapterFactory = new AdapterFactory(),
    private readonly gitService: GitService = new GitService(),
    private readonly compressionEngine: SemanticCompressionEngine = new SemanticCompressionEngine(),
    private readonly sessionStore: SessionStore = new SessionStore(),
    private readonly hydrationEngine: HydrationEngine = new HydrationEngine(),
    private readonly supervisor: ProcessSupervisor = new ProcessSupervisor()
  ) {}

  /**
   * Executa a orquestração completa da esteira de Context Handoff.
   */
  public async executeHandoff(
    options: HandoffOptions,
    spawnProcess: boolean = true
  ): Promise<HandoffExecutionResult> {
    const { workspacePath, targetAgent, sourceAgent, userPrompt, strictGit = false, onChildExit } = options;

    // 1. Carregar sessão anterior
    const previousSession = await this.sessionStore.loadLatest(workspacePath);

    // 2. Validação de Git e detecção de branch drift (Lacuna 3 & Artigo V)
    const branchValidation = await this.gitService.validateBranchConsistency(
      workspacePath,
      previousSession || undefined
    );

    if (strictGit && !branchValidation.isConsistent) {
      throw new Error(
        `[Strict Git] Handoff bloqueado por divergência de branch: ${branchValidation.warningMessage}`
      );
    }

    // 3. Resolução dos adaptadores de origem e destino
    const resolvedSourceAdapter = sourceAgent
      ? this.adapterFactory.getAdapter(sourceAgent)
      : await this.adapterFactory.autoDetectSource(workspacePath);

    const resolvedTargetAdapter = this.adapterFactory.getAdapter(targetAgent);

    // 4. Extração de logs do agente de origem
    const sessionInfo = await resolvedSourceAdapter.extract(workspacePath);

    // 5. Síntese Semântica (compress ou merge)
    let currentSession: HandoffSession;
    if (previousSession) {
      currentSession = await this.compressionEngine.merge({
        rawTranscript: sessionInfo.rawTranscript,
        workspacePath,
        sourceAgent: resolvedSourceAdapter.agentName,
        targetAgent: resolvedTargetAdapter.agentName,
        systemPrompt: 'Reconcilie o Grafo Semântico consolidado de Context Handoff.',
        previousSession,
      });
    } else {
      currentSession = await this.compressionEngine.compress({
        rawTranscript: sessionInfo.rawTranscript,
        workspacePath,
        sourceAgent: resolvedSourceAdapter.agentName,
        targetAgent: resolvedTargetAdapter.agentName,
        systemPrompt: 'Gere o Grafo Semântico inicial de Context Handoff.',
      });
    }

    // 6. Injeção opcional do UserNode (diretiva humana de alta prioridade)
    if (userPrompt && userPrompt.trim().length > 0) {
      const now = new Date().toISOString();
      const userNode: UserNode = {
        id: `user-directive-${Date.now()}`,
        type: 'UserNode',
        label: 'Diretiva do Operador',
        content_summary: userPrompt.trim().slice(0, 150),
        status: 'prioritized',
        injected_prompt: userPrompt.trim(),
        created_at: now,
        updated_at: now,
      };
      currentSession.nodes.unshift(userNode as any);
    }

    // 7. Persistir sessão consolidada
    await this.sessionStore.saveLatest(workspacePath, currentSession);

    // 8. Hidratação do arquivo .handoff_context.md no workspace
    const hydration = await this.hydrationEngine.hydrate(workspacePath, currentSession);

    // 9. Inicialização e supervisão do processo filho (se solicitado)
    let childProcess: ChildProcess | undefined;
    let supervisorPromise: Promise<number> | undefined;

    if (spawnProcess) {
      const spawnConfig = resolvedTargetAdapter.getSpawnConfig(
        workspacePath,
        hydration.contextFilePath,
        userPrompt
      );

      childProcess = spawn(spawnConfig.command, spawnConfig.args, {
        cwd: workspacePath,
        stdio: 'inherit',
        env: {
          ...process.env,
          ...spawnConfig.env,
          HANDOFF_CONTEXT_FILE: hydration.contextFilePath,
        },
      });

      supervisorPromise = this.supervisor.supervise({
        childProcess,
        workspacePath,
        session: currentSession,
        contextFileName: '.handoff_context.md',
        onSessionExit: onChildExit,
      });
    }

    return {
      session: currentSession,
      branchValidation,
      hydration,
      childProcess,
      supervisorPromise,
    };
  }

  public async getLatestGraph(workspacePath: string): Promise<HandoffSession | null> {
    return this.sessionStore.loadLatest(workspacePath);
  }

  public async clearSession(workspacePath: string): Promise<void> {
    await this.sessionStore.clearSession(workspacePath);
    await this.hydrationEngine.cleanup(workspacePath);
  }
}
