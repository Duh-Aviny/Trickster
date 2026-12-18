import type { NetworkInterfaceInfo } from 'node:os';

/**
 * Encontra a "placa de rede" do Radmin VPN.
 * Regra: nome da interface contém "Radmin" OU endereço IPv4 na faixa 26.0.0.0/8
 * (faixa usada pelo Radmin VPN). Mesma regra validada no Laboratório (teste 6).
 */
export interface RadminInterface {
  name: string;
  address: string;
  /** Endereço de "todos da rede" (ex.: 26.255.255.255), calculado pela máscara. */
  broadcast: string;
}

export function detectRadmin(ifaces: NodeJS.Dict<NetworkInterfaceInfo[]>): RadminInterface | null {
  let byName: RadminInterface | null = null;
  let byRange: RadminInterface | null = null;
  for (const [name, list] of Object.entries(ifaces)) {
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const found = {
        name,
        address: info.address,
        broadcast: broadcastOf(info.address, info.netmask),
      };
      if (!byName && /radmin/i.test(name)) byName = found;
      if (!byRange && info.address.startsWith('26.')) byRange = found;
    }
  }
  return byName ?? byRange;
}

export function broadcastOf(address: string, netmask: string): string {
  const a = address.split('.').map(Number);
  const m = netmask.split('.').map(Number);
  if (a.length !== 4 || m.length !== 4 || [...a, ...m].some((n) => !Number.isInteger(n))) {
    return '255.255.255.255';
  }
  return a.map((n, i) => (n & (m[i] ?? 0)) | (~(m[i] ?? 0) & 255)).join('.');
}

/** Lê "ip" ou "ip:porta" digitado pela pessoa. Só IPv4. */
export function parseAddress(
  text: string,
  defaultPort: number,
): { host: string; port: number } | null {
  const m = /^\s*(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?\s*$/.exec(text);
  if (!m) return null;
  const host = m[1] ?? '';
  if (host.split('.').some((p) => Number(p) > 255)) return null;
  const port = m[2] ? Number(m[2]) : defaultPort;
  if (port < 1 || port > 65_535) return null;
  return { host, port };
}
