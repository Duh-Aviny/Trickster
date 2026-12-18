import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';

/**
 * Executa o componente nativo tf-audio.exe e devolve o JSON que ele imprime.
 * Testes 1 e 7.
 */

export function tfAudioPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'tf-audio.exe')
    : join(app.getAppPath(), '..', '..', 'native', 'tf-audio', 'dist', 'tf-audio.exe');
}

export type ToolResult =
  { ok: true; data: Record<string, unknown> } | { ok: false; error: string; raw?: string };

export function parseToolOutput(stdout: string): ToolResult {
  const line = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
  if (!line) return { ok: false, error: 'tf-audio não respondeu nada' };
  try {
    const data = JSON.parse(line) as Record<string, unknown>;
    if (data['ok'] === false) {
      return {
        ok: false,
        error: `${String(data['error'])} (${String(data['hr'] ?? '')})`,
        raw: line,
      };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Resposta inválida do tf-audio', raw: line.slice(0, 500) };
  }
}

export function runTfAudio(args: string[], timeoutMs = 30_000): Promise<ToolResult> {
  if (process.platform !== 'win32') {
    return Promise.resolve({ ok: false, error: 'Disponível só no Windows' });
  }
  const exe = tfAudioPath();
  if (!existsSync(exe))
    return Promise.resolve({ ok: false, error: `tf-audio.exe não encontrado em ${exe}` });
  return new Promise((resolve) => {
    execFile(
      exe,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        const parsed = parseToolOutput(stdout ?? '');
        // Código de saída 2 = captura com falha parcial: o JSON ainda é útil.
        if (parsed.ok || !err) resolve(parsed);
        else
          resolve({ ok: false, error: `${err.message}${parsed.ok ? '' : ` — ${parsed.error}`}` });
      },
    );
  });
}
