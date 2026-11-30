import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { LayeredCredentialProvider } from '../security/credentials.provider.js';

export interface DoctorCheck {
  name: string;
  ok: boolean;
  /** Obrigatório: se falhar, o handoff não funciona. Os demais só limitam (ex.: cai no fallback). */
  required: boolean;
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
}

export interface DoctorDeps {
  /** PATH onde procurar os binários; padrão: process.env.PATH. */
  pathEnv?: string;
  fetch?: typeof fetch;
  credentials?: Pick<LayeredCredentialProvider, 'hasValidKey'>;
}

const AGENT_BINARIES = ['claude', 'agy', 'opencode', 'hermes'];
const OLLAMA_DEFAULT_MODEL = 'qwen2.5-coder:7b';

/** shortcut: não considera PATHEXT do Windows; tratar se o GCH passar a rodar lá. */
function onPath(command: string, pathEnv: string): string | undefined {
  for (const dir of pathEnv.split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(dir, command);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // segue para o próximo diretório
    }
  }
  return undefined;
}

function run(cmd: string, cwd?: string): string | undefined {
  try {
    return execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
  } catch {
    return undefined;
  }
}

async function checkOllama(fetchImpl: typeof fetch): Promise<DoctorCheck> {
  const host = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const base = { name: 'ollama', required: false };
  try {
    const response = await fetchImpl(`${host}/api/tags`, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) return { ...base, ok: false, detail: `${host} respondeu ${response.status}` };
    const data = (await response.json()) as { models?: { name?: string }[] };
    const hasModel = (data.models ?? []).some((m) => m.name === OLLAMA_DEFAULT_MODEL);
    return hasModel
      ? { ...base, ok: true, detail: `${host} no ar, com ${OLLAMA_DEFAULT_MODEL}` }
      : { ...base, ok: false, detail: `${host} no ar, sem o modelo: rode \`ollama pull ${OLLAMA_DEFAULT_MODEL}\`` };
  } catch (error) {
    const reason = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error);
    return { ...base, ok: false, detail: `${host} fora do ar (${reason})` };
  }
}

/**
 * Diagnóstico só de leitura da instalação e do ambiente. Nunca devolve o valor de uma chave,
 * só se ela existe. Usado pelo `handoff doctor` e pela tool MCP `check_setup`.
 */
export async function runDoctor(workspacePath: string, deps: DoctorDeps = {}): Promise<DoctorReport> {
  const pathEnv = deps.pathEnv ?? process.env.PATH ?? '';
  const credentials = deps.credentials ?? new LayeredCredentialProvider();
  const checks: DoctorCheck[] = [];

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.push({ name: 'node >= 22', ok: nodeMajor >= 22, required: true, detail: `node ${process.versions.node}` });

  const gitVersion = run('git --version');
  checks.push({ name: 'git', ok: Boolean(gitVersion), required: true, detail: gitVersion ?? 'git não encontrado' });

  const inRepo = run('git rev-parse --is-inside-work-tree', workspacePath) === 'true';
  checks.push({
    name: 'repositório git',
    ok: inRepo,
    required: false,
    detail: inRepo ? workspacePath : `${workspacePath} não é repositório git: sem branch, arquivos modificados nem exclude`,
  });

  const handoffBin = onPath('handoff', pathEnv);
  checks.push({
    name: 'handoff no PATH',
    ok: Boolean(handoffBin),
    required: false,
    detail: handoffBin ?? 'não encontrado: rode `npm link` na pasta do projeto',
  });

  for (const agent of AGENT_BINARIES) {
    const found = onPath(agent, pathEnv);
    checks.push({ name: `agente ${agent}`, ok: Boolean(found), required: false, detail: found ?? 'não instalado' });
  }

  for (const provider of ['gemini', 'anthropic']) {
    const hasKey = await credentials.hasValidKey(provider);
    checks.push({
      name: `chave ${provider}`,
      ok: hasKey,
      required: false,
      detail: hasKey ? 'configurada' : `ausente: exporte ${provider.toUpperCase()}_API_KEY no seu shell`,
    });
  }

  checks.push(await checkOllama(deps.fetch ?? fetch));

  if (process.env.GCH_PROVIDER) {
    checks.push({ name: 'GCH_PROVIDER', ok: true, required: false, detail: `forçado: ${process.env.GCH_PROVIDER}` });
  }

  return { ok: checks.every((c) => c.ok || !c.required), checks };
}
