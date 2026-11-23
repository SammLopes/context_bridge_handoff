export interface AgentSessionInfo {
  sourceAgent: string;
  rawTranscript: string;
  lastModified: number;
  metadata?: Record<string, any>;
}

export interface AgentSpawnConfig {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface AgentAdapter {
  readonly agentName: string;
  readonly displayName: string;

  /**
   * Detecta se o agente em questão operou no workspace informado.
   */
  detect(workspacePath: string): Promise<boolean>;

  /**
   * Extrai a transcrição recente ou histórico conversacional do agente.
   */
  extract(workspacePath: string): Promise<AgentSessionInfo>;

  /**
   * Prepara o workspace para recepção do contexto gerado pelo handoff.
   */
  inject(workspacePath: string, contextFilePath: string): Promise<void>;

  /**
   * Retorna o comando e argumentos para inicialização do agente alvo.
   */
  getSpawnConfig(workspacePath: string, contextFilePath: string, inlinePrompt?: string): AgentSpawnConfig;
}
