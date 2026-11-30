import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Regras determinísticas, sem LLM, para o fallback: limpar o transcript e tirar dele
 * a última solicitação, os arquivos citados e os erros.
 * shortcut: os limites (40 linhas, 20+20, 5 erros) são palpites iniciais; calibrar com sessões reais.
 */
export const LONG_ENTRY_LINES = 40;
export const KEEP_EDGE_LINES = 20;
export const MAX_ERROR_NODES = 5;

const ENTRY_START = /^\[([A-Z_]+)\]: ?/;
const PATH_TOKEN = /(?<![\w@./-])((?:\/|\.{1,2}\/)?[\w@-][\w@.-]*(?:\/[\w@.-]+)*\.[A-Za-z0-9]{1,8})(?::(\d+))?/g;
// A linha tem de COMEÇAR com o erro (`AssertionError: ...`, `FAIL ...`): a prosa que só menciona
// um erro ("aparece `fetch failed`") não é erro, e no Claude a saída de ferramenta nem entra.
const ERROR_LINE = /^(?:(\w*(?:Error|Exception))\b|FAIL\b)/;

interface Entry {
  role: string;
  text: string;
}

/** Quebra o transcript nas entradas `[ROLE]: texto` que os adaptadores geram. */
function splitEntries(raw: string): Entry[] {
  const entries: Entry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const match = ENTRY_START.exec(line);
    if (match || entries.length === 0) {
      entries.push({ role: match?.[1] ?? '', text: match ? line.slice(match[0].length) : line });
    } else {
      entries[entries.length - 1].text += `\n${line}`;
    }
  }
  return entries;
}

function renderEntry(entry: Entry): string {
  return entry.role ? `[${entry.role}]: ${entry.text}` : entry.text;
}

/**
 * Encurta saídas longas (menos as do usuário) e mostra uma vez só cada bloco repetido,
 * na posição mais recente.
 */
export function cleanTranscript(raw: string): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  const entries = splitEntries(raw);

  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    const lines = entry.text.split('\n');
    if (entry.role !== 'USER' && lines.length > LONG_ENTRY_LINES) {
      entry.text = [
        ...lines.slice(0, KEEP_EDGE_LINES),
        `  … (saída de ${lines.length} linhas encurtada: ${KEEP_EDGE_LINES} primeiras + ${KEEP_EDGE_LINES} últimas)`,
        ...lines.slice(-KEEP_EDGE_LINES),
      ].join('\n');
    }
    const rendered = renderEntry(entry);
    if (seen.has(rendered)) continue;
    seen.add(rendered);
    kept.unshift(rendered);
  }

  return kept.join('\n');
}

/** Texto da última mensagem `[USER]`, ou undefined se não houver. */
export function lastUserRequest(raw: string): string | undefined {
  const users = splitEntries(raw).filter((e) => e.role === 'USER' && e.text.trim().length > 0);
  return users.length > 0 ? users[users.length - 1].text.trim() : undefined;
}

/** Caminho relativo ao workspace de um token citado, se ele for um arquivo dentro do workspace. */
function toWorkspaceFile(token: string, workspacePath: string): string | undefined {
  const root = path.resolve(workspacePath);
  const absolute = path.resolve(root, token);
  const relative = path.relative(root, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
  try {
    return fs.statSync(absolute).isFile() ? relative.split(path.sep).join('/') : undefined;
  } catch {
    return undefined;
  }
}

/** Arquivos do workspace citados no texto, com a contagem de citações. */
export function citedPaths(raw: string, workspacePath: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const match of raw.matchAll(PATH_TOKEN)) {
    const file = toWorkspaceFile(match[1], workspacePath);
    if (file) counts.set(file, (counts.get(file) ?? 0) + 1);
  }
  return counts;
}

export interface ErrorHit {
  id: string;
  label: string;
  line: string;
  /** `arquivo:linha` citado na linha do erro ou nas 3 seguintes. */
  location?: string;
  /** Arquivo do workspace do `location`, para a aresta AFFECTED. */
  file?: string;
}

/** Até MAX_ERROR_NODES linhas de erro distintas, as mais recentes, com id estável pelo texto. */
export function errorHits(raw: string, workspacePath: string): ErrorHit[] {
  const lines = raw.split(/\r?\n/).map((l) => l.replace(ENTRY_START, '').trim().replace(/\s+/g, ' '));
  const byLine = new Map<string, ErrorHit>();

  lines.forEach((line, index) => {
    const match = ERROR_LINE.exec(line);
    if (!match) return;
    const text = line.slice(0, 500);

    let location: string | undefined;
    let file: string | undefined;
    for (const near of lines.slice(index, index + 4)) {
      for (const token of near.matchAll(PATH_TOKEN)) {
        const candidate = toWorkspaceFile(token[1], workspacePath);
        if (candidate && token[2]) {
          location = `${candidate}:${token[2]}`;
          file = candidate;
          break;
        }
      }
      if (location) break;
    }

    byLine.delete(text);
    byLine.set(text, {
      id: `error-${crypto.createHash('sha1').update(text).digest('hex').slice(0, 8)}`,
      label: (match[1] ?? match[0]).slice(0, 80),
      line: text,
      location,
      file,
    });
  });

  return Array.from(byLine.values()).slice(-MAX_ERROR_NODES);
}
