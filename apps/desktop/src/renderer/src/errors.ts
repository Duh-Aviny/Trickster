import type { RendererError } from '@tf/protocol';

/** Envia o erro ao processo principal (que grava no log). Nunca lança. */
export function reportError(error: unknown, source: RendererError['source']): void {
  const err = error instanceof Error ? error : new Error(String(error));
  const payload: RendererError = {
    message: err.message.slice(0, 2_000) || 'Erro sem mensagem',
    source,
    ...(err.stack ? { stack: err.stack.slice(0, 10_000) } : {}),
  };
  try {
    void window.tf?.reportError(payload).catch(() => undefined);
  } catch {
    // ignora: reportar erro nunca pode gerar outro erro
  }
}

/** Captura erros não tratados da interface (centralizado). */
export function installGlobalErrorHandlers(): void {
  window.addEventListener('error', (e) => reportError(e.error ?? e.message, 'window.onerror'));
  window.addEventListener('unhandledrejection', (e) => reportError(e.reason, 'unhandledrejection'));
}
