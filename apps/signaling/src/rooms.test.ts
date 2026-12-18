import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, parseServerMessage, type ServerMessage } from '@tf/protocol';
import { startRoomServer, type RoomServer } from './server.js';

const silent = { info: () => {}, warn: () => {}, error: () => {} };
let server: RoomServer | null = null;
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await server?.close();
  server = null;
});

async function start(extra: Partial<Parameters<typeof startRoomServer>[0]> = {}) {
  server = await startRoomServer({
    host: '127.0.0.1',
    port: 0,
    serverVersion: 'test',
    roomName: 'Sala do Alice',
    ownerName: 'Alice',
    random: () => 0,
    logger: silent,
    ...extra,
  });
  return server;
}

async function connect(s: RoomServer) {
  const ws = new WebSocket(`ws://${s.host}:${s.port}`);
  sockets.push(ws);
  const inbox: ServerMessage[] = [];
  const waiters: Array<(m: ServerMessage) => void> = [];
  ws.on('message', (data) => {
    const parsed = parseServerMessage(data.toString());
    if (!parsed.ok) throw new Error('servidor mandou mensagem inválida: ' + parsed.detail);
    const w = waiters.shift();
    if (w) w(parsed.value);
    else inbox.push(parsed.value);
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  const next = (ms = 2000) =>
    new Promise<ServerMessage>((resolve, reject) => {
      const queued = inbox.shift();
      if (queued) return resolve(queued);
      const timer = setTimeout(() => reject(new Error('timeout')), ms);
      waiters.push((m) => {
        clearTimeout(timer);
        resolve(m);
      });
    });
  /** Espera uma mensagem de um tipo, descartando as outras. */
  const until = async <T extends ServerMessage['type']>(type: T) => {
    for (;;) {
      const m = await next();
      if (m.type === type) return m as Extract<ServerMessage, { type: T }>;
    }
  };
  const send = (o: unknown) => ws.send(JSON.stringify(o));
  const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)));
  return { ws, next, until, send, closed };
}

const hello = (name: string, extra: object = {}) => ({
  type: 'hello',
  protocolVersion: PROTOCOL_VERSION,
  appVersion: '0.2.0',
  displayName: name,
  ...extra,
});

const waitFor = async (cond: () => boolean, ms = 2000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('condição não aconteceu');
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** Entra na sala aberta (D-125): hello → "entrar" → dentro, sem esperar o dono. */
async function join(s: RoomServer, name: string) {
  const c = await connect(s);
  c.send(hello(name));
  await c.until('welcome');
  c.send({ type: 'knock' });
  const joined = await c.until('joined');
  return { ...c, joined };
}

/**
 * Prepara um pedido na porta: alguém entra, o dono remove, e uma conexão nova do mesmo
 * endereço tenta entrar de novo (D-126) — aí precisa bater.
 */
async function knockAfterRemoval(s: RoomServer, name: string) {
  const first = await join(s, name);
  s.removeMember(first.joined.memberId);
  await first.closed;
  const c = await connect(s);
  c.send(hello(name));
  await c.until('welcome');
  c.send({ type: 'knock' });
  await c.until('knock-pending');
  return c;
}

describe('sala aberta e porta só para quem foi removido', () => {
  it('welcome mostra nome da sala, dono e lotação', async () => {
    const c = await connect(await start());
    c.send(hello('Lucas'));
    const w = await c.until('welcome');
    expect(w.room).toEqual({ name: 'Sala do Alice', ownerName: 'Alice', count: 1, max: 5 });
  });

  it('entra direto, sem pedido para o dono, com a carta Rei', async () => {
    const s = await start();
    const lucas = await join(s, 'Lucas');
    const state = await lucas.until('room-state');
    expect(state.members.map((m) => [m.name, m.card.rank, m.isOwner])).toEqual([
      ['Alice', 'A', true],
      ['Lucas', 'K', false],
    ]);
    expect(s.snapshot().knocks).toEqual([]);
    expect(lucas.joined.memberId).toMatch(/^[0-9a-f]+$/);
  });

  it('dono remove alguém: a pessoa recebe "removida" e sai da sala', async () => {
    const s = await start();
    const bia = await join(s, 'Bia');
    const lucas = await join(s, 'Lucas');
    expect(s.removeMember(bia.joined.memberId)).toBe(true);
    expect(await bia.until('room-closed')).toEqual({ type: 'room-closed', reason: 'removed' });
    await bia.closed;
    let st = await lucas.until('room-state');
    while (st.members.length !== 2) st = await lucas.until('room-state');
    expect(st.members.map((m) => m.name)).toEqual(['Alice', 'Lucas']);
    expect(s.removeMember(s.ownerId)).toBe(false); // o dono não se remove
    expect(s.removeMember('ffffffff')).toBe(false);
  });

  it('removido que tenta voltar precisa bater; dono aceita → entra e volta a entrar direto', async () => {
    const s = await start();
    const c = await knockAfterRemoval(s, 'Bia');
    expect(s.snapshot().knocks.map((k) => k.name)).toEqual(['Bia']);
    s.answerKnock(s.snapshot().knocks[0]!.id, true);
    const joined = await c.until('joined');
    // Aceito: se sair e voltar, entra direto de novo.
    c.send({ type: 'leave' });
    await waitFor(() => s.snapshot().members.length === 1);
    const again = await join(s, 'Bia');
    expect(again.joined.memberId).not.toBe(joined.memberId);
  });

  it('removido tentando voltar pela volta automática (resumeToken) não entra', async () => {
    const s = await start({ reconnectWindowMs: 2000 });
    const b = await join(s, 'B');
    s.removeMember(b.joined.memberId);
    await b.closed;
    const c = await connect(s);
    c.send(hello('B', { resumeToken: b.joined.resumeToken }));
    await c.until('welcome');
    c.send({ type: 'ping', t: 1 });
    expect((await c.next()).type).toBe('pong'); // não recebeu "joined"
    expect(s.snapshot().members).toHaveLength(1);
  });

  it('dono recusa → recebe "refused"', async () => {
    const s = await start();
    const c = await knockAfterRemoval(s, 'Bia');
    expect(s.answerKnock(s.snapshot().knocks[0]!.id, false)).toBe(true);
    expect(await c.until('knock-result')).toEqual({
      type: 'knock-result',
      accepted: false,
      reason: 'refused',
    });
    expect(s.snapshot().members).toHaveLength(1);
  });

  it('sem resposta → recusado sozinho ("timeout")', async () => {
    const s = await start({ knockTimeoutMs: 100 });
    const c = await knockAfterRemoval(s, 'Bia');
    expect((await c.until('knock-result')).reason).toBe('timeout');
    expect(s.snapshot().knocks).toEqual([]);
  });

  it('quem desiste ou desconecta some da lista de pedidos', async () => {
    const s = await start();
    const a = await knockAfterRemoval(s, 'A');
    a.send({ type: 'cancel-knock' });
    await waitFor(() => s.snapshot().knocks.length === 0);
    a.send({ type: 'knock' });
    await a.until('knock-pending');
    a.ws.close();
    await waitFor(() => s.snapshot().knocks.length === 0);
  });

  it('bater sem apresentação é recusado', async () => {
    const c = await connect(await start());
    c.send({ type: 'knock' });
    expect(await c.next()).toMatchObject({ type: 'error', code: 'not_identified' });
  });

  it('sala com 5 pessoas recusa na hora ("full")', async () => {
    const s = await start();
    const names = ['B', 'C', 'D', 'E'];
    const joined = [];
    for (const n of names) joined.push(await join(s, n));
    expect(s.snapshot().members.map((m) => m.card.rank)).toEqual(['A', 'K', 'Q', 'J', '10']);
    const extra = await connect(s);
    extra.send(hello('F'));
    expect((await extra.until('welcome')).room.count).toBe(5);
    extra.send({ type: 'knock' });
    expect(await extra.until('knock-result')).toMatchObject({ accepted: false, reason: 'full' });
  });

  it('naipes não se repetem enquanto houver naipe livre', async () => {
    const s = await start({ random: Math.random });
    for (const n of ['B', 'C', 'D']) await join(s, n);
    const suits = s.snapshot().members.map((m) => m.card.suit);
    expect(new Set(suits).size).toBe(4);
  });
});

describe('sala: sair, cair, voltar, fechar', () => {
  it('sair libera a carta para o próximo', async () => {
    const s = await start();
    const b = await join(s, 'B');
    await join(s, 'C');
    b.send({ type: 'leave' });
    await waitFor(() => s.snapshot().members.length === 2);
    await join(s, 'D');
    expect(s.snapshot().members.find((m) => m.name === 'D')?.card.rank).toBe('K');
  });

  it('queda: lugar guardado e volta com resumeToken sem bater', async () => {
    const s = await start({ reconnectWindowMs: 2000 });
    const b = await join(s, 'B');
    b.ws.terminate();
    await waitFor(() => s.snapshot().members.find((m) => m.name === 'B')?.connected === false);
    const again = await connect(s);
    again.send(hello('B', { resumeToken: b.joined.resumeToken }));
    await again.until('welcome');
    const j = await again.until('joined');
    expect(j.memberId).toBe(b.joined.memberId);
    await waitFor(() => s.snapshot().members.find((m) => m.name === 'B')?.connected === true);
  });

  it('queda longa: sai da sala depois do tempo de volta', async () => {
    const s = await start({ reconnectWindowMs: 100 });
    const b = await join(s, 'B');
    b.ws.terminate();
    await waitFor(() => s.snapshot().members.length === 1, 1500);
  });

  it('resumeToken errado não dá acesso', async () => {
    const s = await start();
    await join(s, 'B');
    const intruso = await connect(s);
    intruso.send(hello('X', { resumeToken: 'deadbeefdeadbeef' }));
    await intruso.until('welcome');
    await expect(intruso.until('joined')).rejects.toThrow('timeout');
    expect(s.snapshot().members).toHaveLength(2);
  });

  it('dono fecha → participantes recebem "sala fechada" e quem bateu recebe "closed"', async () => {
    const s = await start();
    const b = await join(s, 'B');
    const c = await knockAfterRemoval(s, 'C');
    await s.close('owner_left');
    server = null;
    expect(await b.until('room-closed')).toEqual({ type: 'room-closed', reason: 'owner_left' });
    expect((await c.until('knock-result')).reason).toBe('closed');
  });

  it('renomear avisa todos', async () => {
    const s = await start();
    const b = await join(s, 'B');
    await b.until('room-state');
    s.rename('Cinema');
    expect((await b.until('room-state')).name).toBe('Cinema');
  });

  it('avisa o app do dono a cada mudança', async () => {
    let changes = 0;
    const s = await start({ onChange: () => changes++ });
    await join(s, 'B');
    expect(changes).toBeGreaterThanOrEqual(1); // entrada (sala aberta: sem pedido)
  });

  it('limita o número de conexões', async () => {
    const s = await start({ maxConnections: 1 });
    await connect(s);
    const second = await connect(s);
    expect(await second.closed).toBe(1013);
  });
});

describe('sala: transmissões e mensagens de vídeo (Etapa 4)', () => {
  it('participante avisa que transmite → todos veem "sharing"', async () => {
    const s = await start();
    const b = await join(s, 'B');
    await b.until('room-state');
    b.send({ type: 'share-state', sharing: true, label: 'Tela 1' });
    const st = await b.until('room-state');
    expect(st.members.find((m) => m.name === 'B')).toMatchObject({
      sharing: true,
      shareLabel: 'Tela 1',
    });
    b.send({ type: 'share-state', sharing: false });
    expect((await b.until('room-state')).members.find((m) => m.name === 'B')?.sharing).toBe(false);
  });

  it('v6: tela inteira e quem controla (só alguém da sala, nunca a própria pessoa)', async () => {
    const s = await start();
    const b = await join(s, 'B');
    const c = await join(s, 'C');
    await b.until('room-state');
    const st0 = await c.until('room-state');
    const cId = st0.members.find((m) => m.name === 'C')!.id;
    const bId = st0.members.find((m) => m.name === 'B')!.id;
    b.send({ type: 'share-state', sharing: true, label: 'Tela 1', screen: true, controller: cId });
    let st = await c.until('room-state');
    expect(st.members.find((m) => m.name === 'B')).toMatchObject({
      shareScreen: true,
      controlledBy: cId,
    });
    // Ela mesma ou alguém de fora não valem.
    b.send({ type: 'share-state', sharing: true, label: 'Tela 1', screen: true, controller: bId });
    st = await c.until('room-state');
    expect(st.members.find((m) => m.name === 'B')?.controlledBy).toBeUndefined();
    b.send({
      type: 'share-state',
      sharing: true,
      label: 'Tela 1',
      screen: true,
      controller: 'ffffffffffffffff',
    });
    st = await c.until('room-state');
    expect(st.members.find((m) => m.name === 'B')?.controlledBy).toBeUndefined();
    // Dono pela função; parou de transmitir = some tudo.
    s.setOwnerSharing(true, 'Monitor', { screen: true, controller: bId });
    st = await c.until('room-state');
    expect(st.members[0]).toMatchObject({ shareScreen: true, controlledBy: bId });
    s.setOwnerSharing(false);
    st = await c.until('room-state');
    expect(st.members[0]?.shareScreen).toBeUndefined();
    expect(st.members[0]?.controlledBy).toBeUndefined();
  });

  it('v6: pedido/resposta/fim do controle passam pela sala como mensagens de vídeo', async () => {
    const s = await start();
    const b = await join(s, 'B');
    const c = await join(s, 'C');
    const st = await c.until('room-state');
    const cId = st.members.find((m) => m.name === 'C')!.id;
    b.send({ type: 'signal', to: cId, data: { kind: 'ctl-request', mouse: true, keyboard: true } });
    const got = await c.until('signal');
    expect(got.data).toEqual({ kind: 'ctl-request', mouse: true, keyboard: true });
  });

  it('dono transmite pela função (sem rede)', async () => {
    const s = await start();
    const b = await join(s, 'B');
    await b.until('room-state');
    s.setOwnerSharing(true, 'Monitor');
    const st = await b.until('room-state');
    expect(st.members[0]).toMatchObject({ isOwner: true, sharing: true, shareLabel: 'Monitor' });
  });

  it('mensagens de vídeo são repassadas entre participantes e para o dono', async () => {
    const got: unknown[] = [];
    const s = await start({ onOwnerSignal: (from, data) => got.push({ from, data }) });
    const b = await join(s, 'B');
    const c = await join(s, 'C');
    const watch = { kind: 'watch', session: 'abcdef0123456789' };
    b.send({ type: 'signal', to: c.joined.memberId, data: watch });
    expect(await c.until('signal')).toEqual({
      type: 'signal',
      from: b.joined.memberId,
      data: watch,
    });
    b.send({ type: 'signal', to: s.ownerId, data: watch });
    await waitFor(() => got.length === 1);
    expect(got[0]).toEqual({ from: b.joined.memberId, data: watch });
    expect(s.sendOwnerSignal(c.joined.memberId, { kind: 'bye', session: 'abcdef0123456789' })).toBe(
      true,
    );
    expect((await c.until('signal')).from).toBe(s.ownerId);
  });

  it('quem não é participante não manda nem transmite', async () => {
    const s = await start();
    const x = await connect(s);
    x.send(hello('X'));
    await x.until('welcome');
    x.send({ type: 'signal', to: s.ownerId, data: { kind: 'bye', session: 'abcdef0123456789' } });
    expect(await x.until('error')).toMatchObject({ code: 'not_member' });
    x.send({ type: 'share-state', sharing: true });
    expect(await x.until('error')).toMatchObject({ code: 'not_member' });
  });

  it('queda de quem transmite: a transmissão cai junto', async () => {
    const s = await start({ reconnectWindowMs: 2000 });
    const b = await join(s, 'B');
    b.send({ type: 'share-state', sharing: true, label: 'Tela 1' });
    await waitFor(() => s.snapshot().members.some((m) => m.sharing));
    b.ws.terminate();
    await waitFor(() => !s.snapshot().members.some((m) => m.sharing));
  });

  it('recusa mensagem de vídeo malformada (SDP gigante)', async () => {
    const s = await start();
    const b = await join(s, 'B');
    b.send({
      type: 'signal',
      to: s.ownerId,
      data: { kind: 'offer', session: 'abcdef0123456789', sdp: 'x'.repeat(40_000) },
    });
    expect(await b.until('error')).toMatchObject({ code: 'invalid_message' });
  });
});

describe('sala: microfone e voz (Etapa 5)', () => {
  it('todo mundo começa com o microfone ligado; mudo e ensurdecido aparecem para todos', async () => {
    const s = await start();
    const b = await join(s, 'B');
    const st0 = await b.until('room-state');
    expect(st0.members.every((m) => m.mic === 'on')).toBe(true);
    b.send({ type: 'mic-state', mic: 'muted' });
    expect((await b.until('room-state')).members.find((m) => m.name === 'B')?.mic).toBe('muted');
    s.setOwnerMic('deaf');
    expect((await b.until('room-state')).members[0]?.mic).toBe('deaf');
  });

  it('quem não entrou não pode mudar o microfone', async () => {
    const s = await start();
    const x = await connect(s);
    x.send({ type: 'hello', protocolVersion: PROTOCOL_VERSION, appVersion: 't', displayName: 'X' });
    await x.until('welcome');
    x.send({ type: 'mic-state', mic: 'muted' });
    expect((await x.until('error')).code).toBe('not_member');
  });

  it('mensagens de voz são repassadas como as de vídeo', async () => {
    const got: unknown[] = [];
    const s = await start({ onOwnerSignal: (from, data) => got.push({ from, data }) });
    const b = await join(s, 'B');
    const c = await join(s, 'C');
    const offer = { kind: 'voice-offer', session: 'abcdef0123456789', sdp: 'v=0' };
    b.send({ type: 'signal', to: c.joined.memberId, data: offer });
    expect(await c.until('signal')).toEqual({
      type: 'signal',
      from: b.joined.memberId,
      data: offer,
    });
    b.send({ type: 'signal', to: s.ownerId, data: offer });
    await waitFor(() => got.length === 1);
    expect(got[0]).toEqual({ from: b.joined.memberId, data: offer });
  });
});
