import { afterEach, describe, expect, it, vi } from 'vitest';
import { startRoomServer, type RoomServer } from '@tf/signaling';
import { RoomClient, type RoomClientEvent } from './room-client';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const silent = { info: () => {}, warn: () => {}, error: () => {} };
let server: RoomServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});
const waitFor = async (cond: () => boolean, ms = 5000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('condição não aconteceu');
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('cliente de sala', () => {
  it('queda rápida: volta sozinho para a sala sem bater de novo', async () => {
    server = await startRoomServer({
      host: '127.0.0.1',
      port: 0,
      serverVersion: 't',
      ownerName: 'Alice',
      logger: silent,
    });
    const events: RoomClientEvent[] = [];
    const c = new RoomClient({
      host: '127.0.0.1',
      port: server.port,
      displayName: 'Lucas',
      appVersion: 't',
      log,
      autoKnock: true,
      retryDelayMs: 100,
      onEvent: (e) => events.push(e),
    });
    c.connect(); // sala aberta (D-125): entra direto
    await waitFor(() => events.some((e) => e.type === 'joined'));
    const before = server.snapshot().members.find((m) => m.name === 'Lucas')!.id;

    // Simula a internet piscando: corta a conexão por baixo.
    (c as unknown as { ws: { terminate(): void } }).ws.terminate();
    await waitFor(() => events.some((e) => e.type === 'reconnecting'));
    await waitFor(() => events.filter((e) => e.type === 'joined').length === 2);
    expect(server.snapshot().members.find((m) => m.name === 'Lucas')?.id).toBe(before);
    expect(server.snapshot().knocks).toEqual([]);
    c.leave();
    await waitFor(() => server!.snapshot().members.length === 1);
  });

  it('dono fecha o programa: participante recebe o aviso de sala fechada', async () => {
    server = await startRoomServer({
      host: '127.0.0.1',
      port: 0,
      serverVersion: 't',
      logger: silent,
    });
    const events: RoomClientEvent[] = [];
    const c = new RoomClient({
      host: '127.0.0.1',
      port: server.port,
      displayName: 'Lucas',
      appVersion: 't',
      log,
      autoKnock: true,
      retryDelayMs: 100,
      reconnectWindowMs: 600,
      onEvent: (e) => events.push(e),
    });
    c.connect(); // sala aberta (D-125): entra direto
    await waitFor(() => events.some((e) => e.type === 'joined'));
    const s = server;
    server = null;
    await s.close('owner_left');
    await waitFor(() => events.some((e) => e.type === 'room-closed'));
    await waitFor(() => events.some((e) => e.type === 'ended'));
  });

  it('dono some de vez (sem aviso): tenta voltar e desiste depois do tempo ("lost")', async () => {
    server = await startRoomServer({
      host: '127.0.0.1',
      port: 0,
      serverVersion: 't',
      logger: silent,
    });
    const events: RoomClientEvent[] = [];
    const c = new RoomClient({
      host: '127.0.0.1',
      port: server.port,
      displayName: 'Lucas',
      appVersion: 't',
      log,
      autoKnock: true,
      retryDelayMs: 100,
      reconnectWindowMs: 700,
      onEvent: (e) => events.push(e),
    });
    c.connect(); // sala aberta (D-125): entra direto
    await waitFor(() => events.some((e) => e.type === 'joined'));
    (c as unknown as { ws: { terminate(): void } }).ws.terminate();
    const s = server;
    server = null;
    await s.close();
    await waitFor(() => events.some((e) => e.type === 'ended' && e.reason === 'lost'), 4000);
    expect(events.some((e) => e.type === 'reconnecting')).toBe(true);
  });
});
