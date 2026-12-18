import {
  ipcContract,
  isIpcChannel,
  type IpcChannel,
  type IpcRequest,
  type IpcResponse,
  type IpcResult,
} from '@tf/protocol';
import type { Logger } from './logger';

/**
 * Registro de operações IPC com lista fechada e validação.
 * - Só canais do contrato (@tf/protocol) podem ser registrados.
 * - Só pedidos vindos da nossa própria interface são atendidos.
 * - Pedido e resposta são validados com Zod.
 * - Erros viram { ok: false } com mensagem genérica (detalhes só no log).
 */

export type IpcHandlers = {
  [C in IpcChannel]: (request: IpcRequest<C>) => IpcResponse<C> | Promise<IpcResponse<C>>;
};

/** Parte mínima do ipcMain usada aqui (facilita testar sem Electron). */
export interface IpcMainLike {
  handle(
    channel: string,
    listener: (event: { senderFrame: { url: string } | null }, ...args: unknown[]) => unknown,
  ): void;
}

export function registerIpcHandlers(
  ipcMain: IpcMainLike,
  handlers: IpcHandlers,
  isTrustedSender: (url: string) => boolean,
  log: Logger,
): void {
  for (const channel of Object.keys(handlers)) {
    if (!isIpcChannel(channel)) throw new Error(`Canal IPC fora do contrato: ${channel}`);
  }

  for (const channel of Object.keys(ipcContract) as IpcChannel[]) {
    const contract = ipcContract[channel];
    const handler = handlers[channel] as (req: unknown) => unknown;

    ipcMain.handle(channel, async (event, ...args): Promise<IpcResult<unknown>> => {
      const senderUrl = event.senderFrame?.url ?? '';
      if (!isTrustedSender(senderUrl)) {
        log.warn(`IPC recusado de origem não confiável`, { channel, senderUrl });
        return { ok: false, error: 'Origem não autorizada' };
      }
      if (args.length > 1) {
        return { ok: false, error: 'Pedido inválido' };
      }
      const req = contract.request.safeParse(args[0]);
      if (!req.success) {
        log.warn('IPC com dados inválidos', { channel, issue: req.error.issues[0]?.message });
        return { ok: false, error: 'Pedido inválido' };
      }
      try {
        const result = await handler(req.data);
        const res = contract.response.safeParse(result);
        if (!res.success) {
          log.error('IPC: resposta fora do contrato', { channel });
          return { ok: false, error: 'Erro interno' };
        }
        return { ok: true, data: res.data };
      } catch (err) {
        log.error(`IPC: erro em ${channel}`, err);
        return { ok: false, error: 'Erro interno' };
      }
    });
  }
}
