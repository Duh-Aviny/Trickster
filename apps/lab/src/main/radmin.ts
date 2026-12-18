import { createSocket } from 'node:dgram';
import type { NetworkInterfaceInfo } from 'node:os';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, parseServerMessage } from '@tf/protocol';
import { startSignalingServer } from '@tf/signaling';

/**
 * Teste 6 — encontra a interface do Radmin VPN e testa abrir o "ponto de encontro" nela.
 * Detecção: nome da interface contém "Radmin" OU endereço IPv4 na faixa 26.0.0.0/8
 * (faixa usada pelo Radmin VPN).
 */

export interface IfaceSummary {
  name: string;
  address: string;
}

export function detectRadmin(ifaces: NodeJS.Dict<NetworkInterfaceInfo[]>): {
  radmin: IfaceSummary | null;
  all: IfaceSummary[];
} {
  const all: IfaceSummary[] = [];
  let byName: IfaceSummary | null = null;
  let byRange: IfaceSummary | null = null;
  for (const [name, list] of Object.entries(ifaces)) {
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const s = { name, address: info.address };
      all.push(s);
      if (!byName && /radmin/i.test(name)) byName = s;
      if (!byRange && info.address.startsWith('26.')) byRange = s;
    }
  }
  return { radmin: byName ?? byRange, all };
}

export async function testRadminBind(address: string): Promise<{
  ws: { ok: boolean; error?: string; port?: number };
  udp: { ok: boolean; error?: string };
}> {
  const silent = { info: () => {}, warn: () => {}, error: () => {} };
  const ws: { ok: boolean; error?: string; port?: number } = { ok: false };
  let server: Awaited<ReturnType<typeof startSignalingServer>> | null = null;
  try {
    server = await startSignalingServer({
      host: address,
      port: 0,
      serverVersion: 'lab',
      logger: silent,
    });
    ws.port = server.port;
    const welcome = await new Promise<boolean>((resolve) => {
      const client = new WebSocket(`ws://${address}:${server!.port}`);
      const timer = setTimeout(() => {
        client.terminate();
        resolve(false);
      }, 4000);
      client.on('open', () =>
        client.send(
          JSON.stringify({
            type: 'hello',
            protocolVersion: PROTOCOL_VERSION,
            appVersion: 'lab',
            displayName: 'Lab',
          }),
        ),
      );
      client.on('message', (d) => {
        const m = parseServerMessage(d.toString());
        clearTimeout(timer);
        client.close();
        resolve(m.ok && m.value.type === 'welcome');
      });
      client.on('error', () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    ws.ok = welcome;
    if (!welcome) ws.error = 'Conexão local ao servidor no IP do Radmin falhou';
  } catch (err) {
    ws.error = err instanceof Error ? err.message : String(err);
  } finally {
    await server?.close();
  }

  const udp = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
    const sock = createSocket('udp4');
    sock.once('error', (e) => {
      sock.close();
      resolve({ ok: false, error: e.message });
    });
    sock.bind(0, address, () => {
      try {
        sock.setBroadcast(true);
        const msg = Buffer.from(JSON.stringify({ tf: 'lab-discovery-test', v: PROTOCOL_VERSION }));
        sock.send(msg, 47801, '26.255.255.255', (e) => {
          sock.close();
          resolve(e ? { ok: false, error: e.message } : { ok: true });
        });
      } catch (e) {
        sock.close();
        resolve({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    });
  });
  return { ws, udp };
}
