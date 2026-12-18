import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, parseServerMessage, type ServerMessage } from '@tf/protocol';
import { startSignalingServer, type SignalingServer } from './server.js';

const silent = { info: () => {}, warn: () => {}, error: () => {} };
let server: SignalingServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

async function start(extra: Partial<Parameters<typeof startSignalingServer>[0]> = {}) {
  server = await startSignalingServer({
    host: '127.0.0.1',
    port: 0,
    serverVersion: 'test',
    logger: silent,
    ...extra,
  });
  return server;
}

/** Cliente simulado que guarda as mensagens recebidas. */
async function connect(s: SignalingServer) {
  const ws = new WebSocket(`ws://${s.host}:${s.port}`);
  const inbox: ServerMessage[] = [];
  const waiters: Array<(m: ServerMessage) => void> = [];
  ws.on('message', (data) => {
    const parsed = parseServerMessage(data.toString());
    if (!parsed.ok) throw new Error('servidor mandou mensagem inválida');
    const w = waiters.shift();
    if (w) w(parsed.value);
    else inbox.push(parsed.value);
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  const next = () =>
    new Promise<ServerMessage>((resolve, reject) => {
      const queued = inbox.shift();
      if (queued) return resolve(queued);
      const timer = setTimeout(() => reject(new Error('timeout')), 2000);
      waiters.push((m) => {
        clearTimeout(timer);
        resolve(m);
      });
    });
  const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)));
  return {
    ws,
    next,
    closed,
    send: (o: unknown) => ws.send(typeof o === 'string' ? o : JSON.stringify(o)),
  };
}

const hello = (extra: object = {}) => ({
  type: 'hello',
  protocolVersion: PROTOCOL_VERSION,
  appVersion: '0.1.0',
  displayName: 'Teste',
  ...extra,
});

describe('servidor de sinalização (estrutura inicial)', () => {
  it('recusa escutar em todas as interfaces', async () => {
    await expect(
      startSignalingServer({ host: '0.0.0.0', port: 0, serverVersion: 't', logger: silent }),
    ).rejects.toThrow(/proibido/);
    await expect(
      startSignalingServer({ host: '::', port: 0, serverVersion: 't', logger: silent }),
    ).rejects.toThrow(/proibido/);
  });

  it('inicia, aceita conexão e encerra', async () => {
    const s = await start();
    expect(s.port).toBeGreaterThan(0);
    const c = await connect(s);
    expect(s.connectionCount()).toBe(1);
    c.ws.close();
    await c.closed;
  });

  it('apresentação: hello → welcome com sessão', async () => {
    const c = await connect(await start());
    c.send(hello());
    const m = await c.next();
    expect(m.type).toBe('welcome');
    if (m.type === 'welcome') expect(m.sessionId).toMatch(/^[0-9a-f]{32}$/);
  });

  it('dois clientes recebem sessões diferentes', async () => {
    const s = await start();
    const a = await connect(s);
    const b = await connect(s);
    a.send(hello({ displayName: 'A' }));
    b.send(hello({ displayName: 'B' }));
    const ma = await a.next();
    const mb = await b.next();
    expect(ma.type === 'welcome' && mb.type === 'welcome' && ma.sessionId !== mb.sessionId).toBe(
      true,
    );
    expect(s.connectionCount()).toBe(2);
  });

  it('recusa versão incompatível e fecha a conexão', async () => {
    const c = await connect(await start());
    c.send(hello({ protocolVersion: PROTOCOL_VERSION + 1 }));
    const m = await c.next();
    expect(m).toMatchObject({ type: 'error', code: 'incompatible_version' });
    expect(await c.closed).toBe(1008);
  });

  it('ping antes do hello é recusado; depois funciona', async () => {
    const c = await connect(await start());
    c.send({ type: 'ping', t: 5 });
    expect(await c.next()).toMatchObject({ type: 'error', code: 'not_identified' });
    c.send(hello());
    await c.next();
    c.send({ type: 'ping', t: 7 });
    expect(await c.next()).toEqual({ type: 'pong', t: 7 });
  });

  it('hello duplicado é recusado', async () => {
    const c = await connect(await start());
    c.send(hello());
    await c.next();
    c.send(hello());
    expect(await c.next()).toMatchObject({ type: 'error', code: 'already_identified' });
  });

  it('mensagens inválidas recebem erro e o servidor continua de pé', async () => {
    const s = await start();
    const c = await connect(s);
    for (const bad of ['{oi', '{"type":"exec","cmd":"calc"}', '[]', 'null']) {
      c.send(bad);
      expect(await c.next()).toMatchObject({ type: 'error', code: 'invalid_message' });
    }
    c.ws.send(Buffer.from([1, 2, 3]), { binary: true });
    expect(await c.next()).toMatchObject({ type: 'error', code: 'invalid_message' });
    // Ainda responde normalmente.
    c.send(hello());
    expect((await c.next()).type).toBe('welcome');
  });

  it('derruba quem manda mensagens demais', async () => {
    const c = await connect(await start({ maxMessagesPerSecond: 5 }));
    for (let i = 0; i < 20; i++) c.send({ type: 'ping', t: i });
    expect(await c.closed).toBe(1008);
  });

  it('derruba quem manda mensagem gigante', async () => {
    const c = await connect(await start());
    c.send('x'.repeat(70 * 1024));
    expect(await c.closed).toBe(1009);
  });

  it('close() encerra conexões abertas', async () => {
    const s = await start();
    const c = await connect(s);
    await s.close();
    server = null;
    await c.closed;
    expect(s.connectionCount()).toBe(0);
  });
});
