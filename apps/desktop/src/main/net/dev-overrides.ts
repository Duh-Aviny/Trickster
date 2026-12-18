import type { DiscoveryTarget } from './discovery';
import type { RadminInterface } from './radmin';

/**
 * Só para desenvolvimento e testes automáticos (o programa instalado ignora isto):
 *   TF_NET_IP=127.0.0.1            → finge que este é o IP do Radmin
 *   TF_DISCOVERY_LISTEN=47811      → porta onde esta cópia escuta avisos
 *   TF_DISCOVERY_SEND=47812,47811  → portas para onde esta cópia manda avisos
 */
export interface DevNetwork {
  findNetwork?: () => RadminInterface | null;
  discoveryListenPort?: number;
  discoveryTargets?: (net: RadminInterface) => DiscoveryTarget[];
}

export function devNetworkOverrides(env: NodeJS.ProcessEnv): DevNetwork | null {
  const ip = env['TF_NET_IP'];
  if (!ip || !/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return null;
  const out: DevNetwork = {
    findNetwork: () => ({ name: 'dev', address: ip, broadcast: ip }),
  };
  const listen = Number(env['TF_DISCOVERY_LISTEN']);
  if (Number.isInteger(listen) && listen > 0) out.discoveryListenPort = listen;
  const send = (env['TF_DISCOVERY_SEND'] ?? '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  if (send.length > 0) out.discoveryTargets = () => send.map((port) => ({ address: ip, port }));
  return out;
}
