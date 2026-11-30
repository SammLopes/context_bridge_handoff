import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { HandoffEngine } from '../core/engine.js';
import { AdapterFactory } from '../adapters/adapter.factory.js';
import { runDoctor } from '../core/doctor.js';

export class HandoffMCPServer {
  private readonly server: McpServer;
  private readonly engine: HandoffEngine;
  private readonly adapterFactory: AdapterFactory;

  constructor(engine?: HandoffEngine, adapterFactory?: AdapterFactory) {
    this.engine = engine || new HandoffEngine();
    this.adapterFactory = adapterFactory || new AdapterFactory();

    this.server = new McpServer({
      name: 'context-handoff-bridge',
      version: '1.1.0',
    });

    this.registerTools();
  }

  public registerTools(): void {
    // Tool 1: get_latest_handoff
    this.server.tool(
      'get_latest_handoff',
      'Obtém o Grafo Semântico consolidado mais recente do workspace ativo.',
      {
        workspacePath: z.string().describe('Caminho absoluto do workspace do projeto'),
      },
      async (args) => {
        const latest = await this.engine.getLatestGraph(args.workspacePath);
        if (!latest) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ message: 'Nenhuma sessão de handoff encontrada para este workspace.' }),
              },
            ],
          };
        }
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(latest, null, 2),
            },
          ],
        };
      }
    );

    // Tool 2: request_handoff
    this.server.tool(
      'request_handoff',
      'Solicita uma transição de contexto para outro agente de IA, sintetizando o histórico recente.',
      {
        workspacePath: z.string().describe('Caminho absoluto do workspace'),
        targetAgent: z.string().describe('Nome do agente alvo (ex: claude, agy, generic)'),
        sourceAgent: z.string().optional().describe('Nome do agente de origem (opcional, auto-detectado)'),
        userPrompt: z.string().optional().describe('Diretiva imperativa para o próximo agente (UserNode)'),
      },
      async (args) => {
        try {
          const result = await this.engine.executeHandoff(
            {
              workspacePath: args.workspacePath,
              targetAgent: args.targetAgent,
              sourceAgent: args.sourceAgent,
              userPrompt: args.userPrompt,
            },
            false // Não faz spawn no modo MCP, apenas prepara o contexto
          );

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    status: 'success',
                    sessionId: result.session.session_id,
                    sourceAgent: result.session.source_agent,
                    targetAgent: result.session.target_agent,
                    contextFilePath: result.hydration.contextFilePath,
                    tokenCount: result.hydration.tokenCount,
                    prunedCount: result.hydration.prunedCount,
                    providerUsed: result.compressionMeta?.providerUsed,
                    usedFallback: result.compressionMeta?.usedFallback ?? false,
                    fallbackReason: result.compressionMeta?.fallbackReason,
                    message: `Handoff gerado em ${result.hydration.contextFilePath}. O agente alvo pode ser inicializado.`,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (error: any) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: JSON.stringify({ error: error.message }),
              },
            ],
          };
        }
      }
    );

    // Tool 4: check_setup (só leitura; nunca devolve o valor de chaves)
    this.server.tool(
      'check_setup',
      'Diagnostica a instalação do GCH: Node, git, binários dos agentes, chaves configuradas (sem o valor) e Ollama. Use para saber por que um handoff caiu no fallback.',
      {
        workspacePath: z.string().describe('Caminho absoluto do workspace do projeto'),
      },
      async (args) => {
        const report = await runDoctor(args.workspacePath);
        return { content: [{ type: 'text', text: JSON.stringify(report, null, 2) }] };
      }
    );

    // Tool 3: list_supported_agents
    this.server.tool(
      'list_supported_agents',
      'Lista os adaptadores de agentes de IA suportados pelo Context Handoff Bridge.',
      {},
      async () => {
        const adapters = this.adapterFactory.listAdapters();
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                adapters.map((a) => ({ name: a.agentName, displayName: a.displayName })),
                null,
                2
              ),
            },
          ],
        };
      }
    );
  }

  public async start(): Promise<void> {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
  }

  public getServer(): McpServer {
    return this.server;
  }
}
