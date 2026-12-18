/**
 * Executa o ponto de encontro sozinho (sem o app). Uso em desenvolvimento e, no futuro,
 * num servidor alugado.
 *
 *   TF_HOST=127.0.0.1 TF_PORT=47800 npm run servidor
 *
 * Sem TF_HOST, escuta só no próprio computador (127.0.0.1). Não existe opção
 * "todas as interfaces": o servidor recusa 0.0.0.0 e ::.
 */
import { startSignalingServer } from './server.js';

const host = process.env.TF_HOST ?? '127.0.0.1';
const port = Number(process.env.TF_PORT ?? '47800');

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error('TF_PORT inválida');
  process.exit(1);
}

const server = await startSignalingServer({ host, port, serverVersion: '0.1.0' });

const shutdown = async (): Promise<void> => {
  console.info('[sinalização] encerrando…');
  await server.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
