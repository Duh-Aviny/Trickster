import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  PROTOCOL_VERSION,
  parseServerMessage,
  type ChatFile,
  type ChatMessage,
  type ServerMessage,
} from '@tf/protocol';
import { startRoomServer, type RoomServer } from './server.js';

/** 0.5.0 (Etapa 5.14): chat de texto guardado no servidor da sala. */

const silent = { info: () => {}, warn: () => {}, error: () => {} };
let server: RoomServer | null = null;
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await server?.close();
  server = null;
});

const ownerInbox: ServerMessage[] = [];
const dropped: string[] = [];
const files = new Map<string, { f: ChatFile; up: string }>();

async function start(extra: Partial<Parameters<typeof startRoomServer>[0]> = {}) {
  ownerInbox.length = 0;
  dropped.length = 0;
  files.clear();
  server = await startRoomServer({
    host: '127.0.0.1',
    port: 0,
    serverVersion: 'test',
    roomName: 'Sala do Alice',
    ownerName: 'Alice',
    random: () => 0,
    logger: silent,
    onOwnerChat: (m) => ownerInbox.push(m),
    chatFiles: {
      take: (id, up) => {
        const x = files.get(id);
        return x && x.up === up ? x.f : null;
      },
      drop: (ids) => dropped.push(...ids),
    },
    ...extra,
  });
  return server;
}

async function join(s: RoomServer, name: string) {
  const ws = new WebSocket(`ws://${s.host}:${s.port}`);
  sockets.push(ws);
  const inbox: ServerMessage[] = [];
  ws.on('message', (d) => {
    const p = parseServerMessage(d.toString());
    if (!p.ok) throw new Error('mensagem inválida do servidor: ' + p.detail);
    inbox.push(p.value);
  });
  await new Promise<void>((r, j) => {
    ws.once('open', r);
    ws.once('error', j);
  });
  const send = (o: unknown) => ws.send(JSON.stringify(o));
  const until = async <T extends ServerMessage['type']>(
    type: T,
    pred: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true,
  ) => {
    const t0 = Date.now();
    for (;;) {
      const i = inbox.findIndex((m) => m.type === type && pred(m as never));
      if (i >= 0) return inbox.splice(i, 1)[0] as Extract<ServerMessage, { type: T }>;
      if (Date.now() - t0 > 2000) throw new Error(`não chegou ${type}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  send({
    type: 'hello',
    protocolVersion: PROTOCOL_VERSION,
    appVersion: '0.5.0',
    displayName: name,
  });
  await until('welcome');
  send({ type: 'knock' });
  const joined = await until('joined');
  return { ws, send, until, inbox, joined, id: joined.memberId };
}

const waitFor = async (cond: () => boolean, ms = 2000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('condição não aconteceu');
    await new Promise((r) => setTimeout(r, 10));
  }
};
const ownerGot = (pred: (m: ServerMessage) => boolean) => waitFor(() => ownerInbox.some(pred));
const cid = (n: number) => n.toString(16).padStart(16, '0');
const send = (text: string, extra: object = {}) => ({
  type: 'chat-send',
  cid: cid(1),
  text,
  files: [],
  mentions: [],
  ...extra,
});

describe('chat da sala', () => {
  it('mensagem chega para todos (dono pelo callback) com nome, horário e cid de quem mandou', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    const lucas = await join(s, 'Lucas');
    star.send(send('oi gente'));
    const a = await star.until('chat-upsert');
    const b = await lucas.until('chat-upsert');
    expect(a.message.text).toBe('oi gente');
    expect(a.message.name).toBe('Beto');
    expect(a.message.from).toBe(star.id);
    expect(a.cid).toBe(cid(1));
    expect(b.message.id).toBe(a.message.id);
    await ownerGot((m) => m.type === 'chat-upsert' && m.message.text === 'oi gente');
    expect(s.chatHistory()).toHaveLength(1);
  });

  it('o dono também manda; quem entra depois recebe o histórico inteiro', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    s.ownerChat(send('primeira') as never);
    star.send(send('segunda'));
    await waitFor(() => s.chatHistory().length === 2);
    const late = await join(s, 'Lucas');
    const h = await late.until('chat-history');
    expect(h.first).toBe(true);
    expect(h.messages.map((m) => m.text)).toEqual(['primeira', 'segunda']);
    expect(h.messages[0]?.name).toBe('Alice');
  });

  it('histórico vazio também chega (para o app limpar o que tinha)', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    const h = await star.until('chat-history');
    expect(h).toEqual({ type: 'chat-history', first: true, messages: [] });
  });

  it('histórico grande chega em pedaços menores que o limite de uma mensagem', async () => {
    const s = await start();
    const big = 'x'.repeat(3_900);
    for (let i = 0; i < 40; i++) s.ownerChat(send(`${i} ${big}`) as never);
    const star = await join(s, 'Beto');
    const parts: Extract<ServerMessage, { type: 'chat-history' }>[] = [];
    parts.push(await star.until('chat-history'));
    while (parts.reduce((n, p) => n + p.messages.length, 0) < 40) {
      parts.push(await star.until('chat-history'));
    }
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]?.first).toBe(true);
    expect(parts.slice(1).every((p) => !p.first)).toBe(true);
    for (const p of parts) expect(JSON.stringify(p).length).toBeLessThan(64 * 1024);
  });

  it('guarda no máximo N mensagens: as mais antigas saem (e os arquivos delas são apagados)', async () => {
    const s = await start({ chatHistoryMax: 3 });
    const star = await join(s, 'Beto');
    files.set('aaaa0000aaaa0000', {
      up: star.id,
      f: { id: 'aaaa0000aaaa0000', name: 'a.png', size: 10, kind: 'image', mime: 'image/png' },
    });
    star.send(send('', { files: ['aaaa0000aaaa0000'] }));
    await waitFor(() => s.chatHistory().length === 1);
    for (const t of ['b', 'c', 'd']) s.ownerChat(send(t) as never);
    expect(s.chatHistory().map((m) => m.text)).toEqual(['b', 'c', 'd']);
    expect(dropped).toEqual(['aaaa0000aaaa0000']);
  });

  it('mensagem vazia (sem texto nem arquivo) é ignorada', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    star.send(send('   \n  '));
    await new Promise((r) => setTimeout(r, 150));
    expect(s.chatHistory()).toHaveLength(0);
  });

  it('marcação com @ guarda só quem está na sala', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    star.send(send('@Alice olha', { mentions: [s.ownerId, 'ffffffffffffffff'] }));
    const m = await star.until('chat-upsert');
    expect(m.message.mentions).toEqual([s.ownerId]);
  });

  it('responder guarda um pedaço da mensagem original', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    s.ownerChat(send('a'.repeat(300)) as never);
    const orig = (await star.until('chat-upsert')).message;
    star.send(send('respondendo', { replyTo: orig.id, cid: cid(2) }));
    const r = await star.until('chat-upsert', (m) => m.cid === cid(2));
    expect(r.message.reply?.id).toBe(orig.id);
    expect(r.message.reply?.name).toBe('Alice');
    expect([...(r.message.reply?.text ?? '')].length).toBe(141);
  });

  it('editar e apagar: só a própria mensagem; apagada perde texto, arquivos e reações', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    const lucas = await join(s, 'Lucas');
    star.send(send('erado'));
    const m = (await star.until('chat-upsert')).message;
    lucas.send({ type: 'chat-edit', id: m.id, text: 'invadido', mentions: [] });
    lucas.send({ type: 'chat-delete', id: m.id });
    await new Promise((r) => setTimeout(r, 150));
    expect(s.chatHistory()[0]?.text).toBe('erado');
    star.send({ type: 'chat-edit', id: m.id, text: 'errado', mentions: [] });
    const e = await lucas.until('chat-upsert', (x) => x.message.edited);
    expect(e.message.text).toBe('errado');
    lucas.send({ type: 'chat-react', id: m.id, emoji: '👍', on: true });
    await waitFor(() => s.chatHistory()[0]?.reactions.length === 1);
    star.send({ type: 'chat-delete', id: m.id });
    const d = await lucas.until('chat-upsert', (x) => x.message.deleted);
    expect(d.message).toMatchObject({ text: '', files: [], reactions: [], deleted: true });
  });

  it('reações: liga/desliga por pessoa, conta quem reagiu e some quando ninguém mais reage', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    const lucas = await join(s, 'Lucas');
    s.ownerChat(send('meme') as never);
    const m = (await star.until('chat-upsert')).message;
    star.send({ type: 'chat-react', id: m.id, emoji: '😂', on: true });
    lucas.send({ type: 'chat-react', id: m.id, emoji: '😂', on: true });
    star.send({ type: 'chat-react', id: m.id, emoji: '😂', on: true }); // repetido: nada muda
    await waitFor(() => s.chatHistory()[0]?.reactions[0]?.by.length === 2);
    const last = (): ChatMessage | undefined => s.chatHistory()[0];
    expect(last()?.reactions).toEqual([{ emoji: '😂', by: [star.id, lucas.id] }]);
    star.send({ type: 'chat-react', id: m.id, emoji: '😂', on: false });
    lucas.send({ type: 'chat-react', id: m.id, emoji: '😂', on: false });
    await waitFor(() => last()?.reactions.length === 0);
  });

  it('reação com texto em vez de emoji é recusada pelo protocolo', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    s.ownerChat(send('x') as never);
    const m = (await star.until('chat-upsert')).message;
    star.send({ type: 'chat-react', id: m.id, emoji: 'oi', on: true });
    const err = await star.until('error');
    expect(err.code).toBe('invalid_message');
  });

  it('arquivo: só entra se foi enviado por quem manda a mensagem', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    const lucas = await join(s, 'Lucas');
    const f: ChatFile = {
      id: 'bbbb1111bbbb1111',
      name: 'foto.png',
      size: 99,
      kind: 'image',
      mime: 'image/png',
    };
    files.set(f.id, { f, up: star.id });
    lucas.send(send('roubando', { files: [f.id], cid: cid(9) }));
    const err = await lucas.until('chat-error');
    expect(err.cid).toBe(cid(9));
    star.send(send('minha foto', { files: [f.id] }));
    const ok = await lucas.until('chat-upsert');
    expect(ok.message.files).toEqual([f]);
  });

  it('"digitando" vai para os outros, não volta para quem digita', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    const lucas = await join(s, 'Lucas');
    star.send({ type: 'chat-typing' });
    const t = await lucas.until('chat-typing');
    expect(t.from).toBe(star.id);
    await ownerGot((m) => m.type === 'chat-typing');
    await new Promise((r) => setTimeout(r, 100));
    expect(star.inbox.some((m) => m.type === 'chat-typing')).toBe(false);
  });

  it('quem não entrou na sala não usa o chat', async () => {
    const s = await start();
    const ws = new WebSocket(`ws://${s.host}:${s.port}`);
    sockets.push(ws);
    const got: ServerMessage[] = [];
    ws.on('message', (d) => {
      const p = parseServerMessage(d.toString());
      if (p.ok) got.push(p.value);
    });
    await new Promise((r) => ws.once('open', r));
    ws.send(
      JSON.stringify({
        type: 'hello',
        protocolVersion: PROTOCOL_VERSION,
        appVersion: 'x',
        displayName: 'Intruso',
      }),
    );
    ws.send(JSON.stringify(send('oi')));
    await waitFor(() => got.some((m) => m.type === 'error'));
    expect(got.find((m) => m.type === 'error')).toMatchObject({ code: 'not_member' });
    expect(s.chatHistory()).toHaveLength(0);
  });

  it('senha de volta identifica a pessoa (balcão de arquivos); senha errada não', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    expect(s.memberByToken(star.joined.resumeToken)).toBe(star.id);
    expect(s.memberByToken('0'.repeat(32))).toBeNull();
    expect(s.memberByToken('../../etc')).toBeNull();
  });

  it('sinal de conexão: o atraso medido vai na lista; mudança pequena não reenvia a lista', async () => {
    const s = await start();
    const star = await join(s, 'Beto');
    star.send({ type: 'ping', t: 1, rtt: 40 });
    await waitFor(() => s.snapshot().members.find((m) => m.id === star.id)?.rtt === 40);
    const before = star.inbox.filter((m) => m.type === 'room-state').length;
    star.send({ type: 'ping', t: 2, rtt: 45 });
    await new Promise((r) => setTimeout(r, 150));
    expect(star.inbox.filter((m) => m.type === 'room-state').length).toBe(before);
    star.send({ type: 'ping', t: 3, rtt: 250 });
    const st = await star.until('room-state', (m) => m.members.some((x) => x.rtt === 250));
    expect(st.members.find((x) => x.isOwner)?.rtt).toBeNull();
  });

  it('a sala fechou: o dono não consegue mais mandar', async () => {
    const s = await start();
    await s.close();
    s.ownerChat(send('depois') as never);
    expect(s.chatHistory()).toHaveLength(0);
    server = null;
  });
});
