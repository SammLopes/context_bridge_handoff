import { spawn, type ChildProcess } from 'node:child_process';
import type { HandoffSession } from '../types/session.js';
import type { AnyGraphNode, UserNode } from '../types/nodes.js';
import { AdapterFactory } from '../adapters/adapter.factory.js';
import { GitService, type BranchValidationResult } from './git.js';
import {
  SemanticCompressionEngine,
  type CompressionExecutionMeta,
} from './compression/compression.engine.js';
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

export interface PreparedHandoff {
  workspacePath: string;
  sourceAgent: string;
  targetAgent: string;
  session: HandoffSession;
  branchValidation: BranchValidationResult;
  compressionMeta: CompressionExecutionMeta | null;
}

export interface HandoffExecutionResult {
  session: HandoffSession;
  branchValidation: BranchValidationResult;
  hydration: HydrationResult;
  compressionMeta?: CompressionExecutionMeta | null;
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
   * Etapa 1: Carrega sessão anterior, valida branch drift, extrai logs e sintetiza/reconcilia o grafo,
   * sem ainda gravar em disco nem disparar o processo filho (permite alerta/curadoria na TUI).
   */
  public async prepareHandoff(options: HandoffOptions): Promise<PreparedHandoff> {
    const { workspacePath, targetAgent, sourceAgent, userPrompt } = options;
    const effectiveStrictGit = options.strictGit ?? process.env.GCH_STRICT_GIT === 'true';

    // 1. Carregar sessão anterior
    const previousSession = await this.sessionStore.loadLatest(workspacePath);

    // 2. Validação de Git e detecção de branch drift (Lacuna 3 & Artigo V)
    const branchValidation = await this.gitService.validateBranchConsistency(
      workspacePath,
      previousSession || undefined
    );

    if (effectiveStrictGit && !branchValidation.isConsistent) {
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
      currentSession = {
        ...currentSession,
        nodes: [userNode, ...currentSession.nodes],
      };
    }

    return {
      workspacePath,
      sourceAgent: resolvedSourceAdapter.agentName,
      targetAgent: resolvedTargetAdapter.agentName,
      session: currentSession,
      branchValidation,
      compressionMeta: this.compressionEngine.getLastExecutionMeta(),
    };
  }

  /**
   * Etapa 2: Aplica curadoria opcional de nós (preservando Tier 1), isola artefatos no Git,
   * persiste `latest.json`, hidrata `.handoff_context.md` e executa `adapter.inject()`.
   */
  public async commitAndHydrate(
    prepared: PreparedHandoff,
    curatedNodes?: AnyGraphNode[]
  ): Promise<{ session: HandoffSession; hydration: HydrationResult }> {
    let finalSession = prepared.session;

    if (curatedNodes) {
      const keptIds = new Set(curatedNodes.map((n) => n.id));
      // Garante preservação incondicional de Tier 1 (UserNode e DecisionNode ativos)
      const finalNodes = prepared.session.nodes.filter(
        (n) =>
          n.type === 'UserNode' ||
          (n.type === 'DecisionNode' && n.status === 'active') ||
          keptIds.has(n.id)
      );
      const validIds = new Set(finalNodes.map((n) => n.id));
      const finalEdges = prepared.session.edges.filter(
        (e) => validIds.has(e.source) && validIds.has(e.target)
      );

      finalSession = {
        ...prepared.session,
        nodes: finalNodes,
        edges: finalEdges,
      };
    }

    // Evita poluição no git status inserindo artefatos do GCH em .git/info/exclude
    await this.gitService.excludeArtifact(prepared.workspacePath, [
      '.handoff_context.md',
      '.handoff/',
    ]);

    // Persistir sessão consolidada (escrita atômica)
    await this.sessionStore.saveLatest(prepared.workspacePath, finalSession);

    // Hidratação do arquivo .handoff_context.md no workspace
    const hydration = await this.hydrationEngine.hydrate(prepared.workspacePath, finalSession);

    // Notificar adaptador alvo para validação/preparação de injeção
    const targetAdapter = this.adapterFactory.getAdapter(prepared.targetAgent);
    await targetAdapter.inject(prepared.workspacePath, hydration.contextFilePath);

    return { session: finalSession, hydration };
  }

  /**
   * Etapa 3: Inicializa o processo filho do agente alvo e inicia supervisão de ciclo de vida.
   */
  public launchAgent(
    prepared: PreparedHandoff,
    session: HandoffSession,
    hydration: HydrationResult,
    options?: {
      userPrompt?: string;
      onChildExit?: (code: number | null, signal: NodeJS.Signals | null) => Promise<void> | void;
    }
  ): { childProcess: ChildProcess; supervisorPromise: Promise<number> } {
    const targetAdapter = this.adapterFactory.getAdapter(prepared.targetAgent);
    const spawnConfig = targetAdapter.getSpawnConfig(
      prepared.workspacePath,
      hydration.contextFilePath,
      options?.userPrompt
    );

    const childProcess = spawn(spawnConfig.command, spawnConfig.args, {
      cwd: prepared.workspacePath,
      stdio: 'inherit',
      env: {
        ...process.env,
        ...spawnConfig.env,
        HANDOFF_CONTEXT_FILE: hydration.contextFilePath,
      },
    });

    const supervisorPromise = this.supervisor.supervise({
      childProcess,
      workspacePath: prepared.workspacePath,
      session,
      contextFileName: '.handoff_context.md',
      onSessionExit: options?.onChildExit,
    });

    return { childProcess, supervisorPromise };
  }

  /**
   * Fachada completa (compatível com chamadas headless e servidor MCP):
   * executa prepareHandoff -> commitAndHydrate -> (opcional) launchAgent.
   */
  public async executeHandoff(
    options: HandoffOptions,
    spawnProcess: boolean = true
  ): Promise<HandoffExecutionResult> {
    const prepared = await this.prepareHandoff(options);
    const { session, hydration } = await this.commitAndHydrate(prepared);

    let childProcess: ChildProcess | undefined;
    let supervisorPromise: Promise<number> | undefined;

    if (spawnProcess) {
      const launched = this.launchAgent(prepared, session, hydration, {
        userPrompt: options.userPrompt,
        onChildExit: options.onChildExit,
      });
      childProcess = launched.childProcess;
      supervisorPromise = launched.supervisorPromise;
    }

    return {
      session,
      branchValidation: prepared.branchValidation,
      hydration,
      compressionMeta: prepared.compressionMeta,
      childProcess,
      supervisorPromise,
    };
  }

  public async getLatestGraph(workspacePath: string): Promise<HandoffSession | null> {
    return this.sessionStore.loadLatest(workspacePath);
  }

  public async validateBranch(workspacePath: string): Promise<BranchValidationResult> {
    const latest = await this.sessionStore.loadLatest(workspacePath);
    return this.gitService.validateBranchConsistency(workspacePath, latest || undefined);
  }

  /**
   * Remove apenas o artefato efêmero `.handoff_context.md`, preservando `.handoff/sessions/latest.json`.
   */
  public async cleanTransient(workspacePath: string): Promise<void> {
    await this.hydrationEngine.cleanup(workspacePath);
    await this.sessionStore.clearTransientArtifacts(workspacePath);
  }

  /**
   * Remove tanto o snapshot histórico (`latest.json`) quanto o artefato efêmero `.handoff_context.md`.
   */
  public async clearSession(workspacePath: string): Promise<void> {
    await this.sessionStore.clearSession(workspacePath);
    await this.hydrationEngine.cleanup(workspacePath);
  }
}
