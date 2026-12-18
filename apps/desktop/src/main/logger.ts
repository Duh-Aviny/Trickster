import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Registro de erros e eventos em arquivo (para diagnóstico).
 * Fica em <dados do app>/logs/trickster.log, com rotação simples.
 * Nunca registra conteúdo de tela, áudio ou teclas.
 */

export type LogLevel = 'info' | 'warn' | 'error';

export interface Logger {
  info(msg: string, extra?: unknown): void;
  warn(msg: string, extra?: unknown): void;
  error(msg: string, extra?: unknown): void;
}

const MAX_BYTES = 1024 * 1024;

export function formatExtra(extra: unknown): string {
  if (extra === undefined) return '';
  if (extra instanceof Error)
    return ` | ${extra.name}: ${extra.message}${extra.stack ? `\n${extra.stack}` : ''}`;
  try {
    return ` | ${JSON.stringify(extra)}`;
  } catch {
    return ' | [não serializável]';
  }
}

export function createFileLogger(dir: string, alsoConsole = true): Logger {
  let file: string | null = null;
  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    file = join(dir, 'trickster.log');
  } catch {
    file = null; // sem disco: segue só no console
  }

  const write = (level: LogLevel, msg: string, extra?: unknown): void => {
    const line = `${new Date().toISOString()} [${level.toUpperCase()}] ${msg}${formatExtra(extra)}\n`;
    if (alsoConsole) {
      if (level === 'error') console.error(line.trimEnd());
      else if (level === 'warn') console.warn(line.trimEnd());
      else console.info(line.trimEnd());
    }
    if (!file) return;
    try {
      if (existsSync(file) && statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`);
      appendFileSync(file, line, 'utf8');
    } catch {
      // Falha ao gravar o log nunca pode derrubar o programa.
    }
  };

  return {
    info: (m, e) => write('info', m, e),
    warn: (m, e) => write('warn', m, e),
    error: (m, e) => write('error', m, e),
  };
}
