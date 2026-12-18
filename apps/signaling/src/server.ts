import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  CHAT_HISTORY_MAX,
  CHAT_REACTIONS_MAX,
  KNOCK_TIMEOUT_MS,
  MAX_ROOM_PARTICIPANTS,
  MAX_SIGNALING_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  RECONNECT_WINDOW_MS,
  isCompatibleProtocol,
  nextCard,
  parseClientMessage,
  type Card,
  type ErrorCode,
  type Member,
  type AvatarMeta,
  type ChatAction,
  type ChatFile,
  type ChatMessage,
  type MicState,
  type RoomClosedReason,
  type ServerMessage,
  type SignalData,
  quoteText,
  rttLevel,
} from '@tf/protocol';

/**
 * Servidor de sala (o "ponto de encontro"), embutido no app de quem cria a sala.
 *
 * Faz:
 * - apresentação (hello → welcome com nome da sala), conferência de versão, ping/pong;
 * - "bater na porta": o pedido fica esperando o dono aceitar ou recusar; sem resposta em
 *   60 s é recusado sozinho; sala cheia (5) recusa na hora;
 * - lista de participantes com cartas (dono = Ás; depois Rei, Dama, Valete, 10);
 * - sair da sala; dono fecha → todos recebem "sala fechada";
 * - queda de participante: o lugar fica guardado 15 s; voltando com o resumeToken, entra
 *   direto, sem bater de novo;
 * - limites: tamanho de mensagem, mensagens por segundo, número de conexões, conexões mortas.
 *
 * O dono não se conecta por rede: ele usa as funções deste objeto (answerKnock, rename…).
 *
 * Segurança: quem chama decide o endereço. Embutido no app, é SEMPRE o IP do Radmin
 * (D-012) — nunca 0.0.0.0.
 */

export interface RoomServerOptions {
  /** Endereço de escuta. Obrigatório: não existe padrão "todas as interfaces". */
  host: string;
  /** Porta. Use 0 para escolher uma porta livre. */
  port: number;
  serverVersion: string;
  roomName?: string;
  /** Foto de perfil do dono (0.4.8) e a porta onde ele a entrega. */
  ownerAvatar?: AvatarMeta | null;
  ownerProfilePort?: number;
  ownerName?: string;
  heartbeatMs?: number;
  maxMessagesPerSecond?: number;
  maxConnections?: number;
  knockTimeoutMs?: number;
  reconnectWindowMs?: number;
  /** Sorteio dos naipes (testes usam um valor fixo). */
  random?: () => number;
  /** Chamado sempre que a sala muda (participantes, pedidos, nome). */
  onChange?: () => void;
  /** Mensagem de vídeo endereçada ao dono (ele não usa rede para falar com a própria sala). */
  onOwnerSignal?: (from: string, data: SignalData) => void;
  /** 0.5.0: novidades do chat para o dono (mensagens, digitando, erros dos pedidos dele). */
  onOwnerChat?: (msg: ServerMessage) => void;
  /**
   * 0.5.0: arquivos do chat guardados no PC do dono. `take` confere que o arquivo existe e foi
   * enviado por aquela pessoa; `drop` apaga arquivos de mensagens apagadas ou que saíram do
   * histórico.
   */
  chatFiles?: {
    take: (id: string, uploader: string) => ChatFile | null;
    drop: (ids: string[]) => void;
  };
  /** Limite do histórico (testes usam um valor pequeno). */
  chatHistoryMax?: number;
  logger?: Pick<Console, 'info' | 'warn' | 'error'>;
}

export interface RoomSnapshot {
  name: string;
  ownerId: string;
  members: Member[];
  knocks: { id: string; name: string }[];
}

export interface RoomServer {
  readonly host: string;
  readonly port: number;
  readonly ownerId: string;
  connectionCount(): number;
  snapshot(): RoomSnapshot;
  /** O dono responde a quem bateu. Devolve false se o pedido não existe mais. */
  answerKnock(id: string, accept: boolean): boolean;
  /**
   * O dono remove alguém da sala (D-126). Até a sala fechar, quem foi removido precisa
   * bater na porta para voltar (reconhecido pelo endereço de rede).
   */
  removeMember(id: string): boolean;
  rename(name: string): void;
  /** O dono começou/parou de transmitir (v6: tela inteira? quem controla?). */
  setOwnerSharing(
    sharing: boolean,
    label?: string,
    extra?: { screen?: boolean; controller?: string | null },
  ): void;
  /** O dono ligou/desligou o microfone ou ensurdeceu. */
  setOwnerMic(mic: MicState): void;
  /** O dono trocou a foto de perfil (0.4.8). */
  setOwnerAvatar(avatar: AvatarMeta | null): void;
  /** O dono manda uma mensagem de vídeo para alguém da sala. */
  sendOwnerSignal(to: string, data: SignalData): boolean;
  /** 0.5.0: o dono usa o chat (mandar, editar, apagar, reagir, digitando). */
  ownerChat(action: ChatAction): void;
  /** Histórico atual do chat (do mais antigo ao mais novo). */
  chatHistory(): ChatMessage[];
  /** Quem é a pessoa com esta senha de volta (para o balcão de arquivos do chat). */
  memberByToken(token: string): string | null;
  close(reason?: RoomClosedReason): Promise<void>;
}

/** Nome antigo (Etapa 2), mantido para o Laboratório. */
export type SignalingServer = RoomServer;
export type SignalingServerOptions = RoomServerOptions;

interface ClientState {
  sessionId: string | null;
  displayName: string | null;
  alive: boolean;
  windowStart: number;
  messagesInWindow: number;
  knockId: string | null;
  /** Endereço de rede da conexão (sem o prefixo IPv6 "::ffff:"). */
  addr: string;
  memberId: string | null;
  /** Foto anunciada no hello (vale quando a pessoa entrar). */
  avatar: AvatarMeta | null;
  profilePort: number;
}

interface MemberState {
  id: string;
  name: string;
  card: Card;
  isOwner: boolean;
  ws: WebSocket | null;
  resumeToken: string;
  lostTimer: NodeJS.Timeout | null;
  joinedAt: number;
  sharing: boolean;
  shareLabel: string | undefined;
  /** v6: transmitindo a tela inteira; quem controla essa tela. */
  shareScreen: boolean;
  controlledBy: string | null;
  mic: MicState;
  /** Endereço de rede (Radmin) de onde a pessoa entrou; para o dono, o da sala. */
  addr: string;
  avatar: AvatarMeta | null;
  profilePort: number;
  /** 0.5.0: atraso até o dono (ms), medido pelo app da pessoa. */
  rtt: number | null;
}

interface KnockState {
  id: string;
  name: string;
  ws: WebSocket;
  timer: NodeJS.Timeout | null;
}

const FORBIDDEN_HOSTS = new Set(['0.0.0.0', '::', '']);
const newId = (bytes = 8) => randomBytes(bytes).toString('hex');

export async function startRoomServer(opts: RoomServerOptions): Promise<RoomServer> {
  if (FORBIDDEN_HOSTS.has(opts.host)) {
    throw new Error(
      'Endereço proibido: o servidor de sala precisa escutar num endereço específico (ex.: IP do Radmin).',
    );
  }
  const log = opts.logger ?? console;
  const heartbeatMs = opts.heartbeatMs ?? 10_000;
  const maxPerSecond = opts.maxMessagesPerSecond ?? 50;
  const maxConnections = opts.maxConnections ?? 16;
  const knockTimeoutMs = opts.knockTimeoutMs ?? KNOCK_TIMEOUT_MS;
  const reconnectWindowMs = opts.reconnectWindowMs ?? RECONNECT_WINDOW_MS;
  const random = opts.random ?? Math.random;
  const onChange = opts.onChange ?? (() => {});

  const wss = new WebSocketServer({
    host: opts.host,
    port: opts.port,
    maxPayload: MAX_SIGNALING_MESSAGE_BYTES,
    perMessageDeflate: false,
  });

  await new Promise<void>((resolve, reject) => {
    wss.once('listening', resolve);
    wss.once('error', reject);
  });

  let roomName = opts.roomName ?? 'Sala';
  const clients = new Map<WebSocket, ClientState>();
  const members = new Map<string, MemberState>();
  const knocks = new Map<string, KnockState>();
  /** Endereços de quem o dono removeu: até a sala fechar, só voltam batendo na porta. */
  const removedAddrs = new Set<string>();
  let closed = false;

  const owner: MemberState = {
    id: newId(),
    name: opts.ownerName ?? 'Dono',
    card: { rank: 'A', suit: 's' },
    isOwner: true,
    ws: null,
    resumeToken: newId(16),
    lostTimer: null,
    joinedAt: Date.now(),
    sharing: false,
    shareLabel: undefined,
    shareScreen: false,
    controlledBy: null,
    mic: 'on',
    addr: opts.host,
    avatar: opts.ownerAvatar ?? null,
    profilePort: opts.ownerProfilePort ?? 0,
    rtt: null,
  };
  owner.card = nextCard([], random) ?? owner.card;
  members.set(owner.id, owner);

  const send = (ws: WebSocket, msg: ServerMessage): void => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const sendError = (ws: WebSocket, code: ErrorCode, message: string): void => {
    send(ws, { type: 'error', code, message });
  };

  /** Só vale como "quem controla" alguém da sala, que não seja a própria pessoa. */
  const validController = (
    m: MemberState,
    sharing: boolean,
    controller: string | null | undefined,
  ): string | null =>
    sharing && controller && controller !== m.id && members.has(controller) ? controller : null;

  const memberList = (): Member[] =>
    [...members.values()]
      .sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || a.joinedAt - b.joinedAt)
      .map((m) => ({
        id: m.id,
        name: m.name,
        card: m.card,
        isOwner: m.isOwner,
        connected: m.isOwner || m.ws !== null,
        sharing: m.sharing,
        ...(m.sharing && m.shareLabel ? { shareLabel: m.shareLabel } : {}),
        ...(m.sharing && m.shareScreen ? { shareScreen: true } : {}),
        ...(m.sharing && m.controlledBy && members.has(m.controlledBy)
          ? { controlledBy: m.controlledBy }
          : {}),
        mic: m.mic,
        addr: m.addr,
        profilePort: m.profilePort,
        avatar: m.avatar,
        rtt: m.isOwner ? null : m.rtt,
      }));

  /** Repassa uma mensagem de vídeo entre pessoas da sala (só entre participantes). */
  const relaySignal = (from: string, to: string, data: SignalData): boolean => {
    if (from === to) return false;
    const target = members.get(to);
    if (!target) return false;
    if (target.isOwner) {
      opts.onOwnerSignal?.(from, data);
      return true;
    }
    if (!target.ws) return false;
    send(target.ws, { type: 'signal', from, data });
    return true;
  };

  const broadcastState = (): void => {
    const msg: ServerMessage = { type: 'room-state', name: roomName, members: memberList() };
    for (const m of members.values()) if (m.ws) send(m.ws, msg);
    onChange();
  };

  const removeKnock = (id: string): KnockState | null => {
    const k = knocks.get(id);
    if (!k) return null;
    if (k.timer) clearTimeout(k.timer);
    knocks.delete(id);
    const st = clients.get(k.ws);
    if (st) st.knockId = null;
    return k;
  };

  const removeMember = (id: string): void => {
    const m = members.get(id);
    if (!m || m.isOwner) return;
    if (m.lostTimer) clearTimeout(m.lostTimer);
    members.delete(id);
    if (m.ws) {
      const st = clients.get(m.ws);
      if (st) st.memberId = null;
    }
  };

  const admit = (k: KnockState): void => {
    const card = nextCard(
      [...members.values()].map((m) => m.card),
      random,
    );
    if (!card) {
      send(k.ws, { type: 'knock-result', accepted: false, reason: 'full' });
      return;
    }
    const m: MemberState = {
      id: newId(),
      name: k.name,
      card,
      isOwner: false,
      ws: k.ws,
      resumeToken: newId(16),
      lostTimer: null,
      joinedAt: Date.now(),
      sharing: false,
      shareLabel: undefined,
      shareScreen: false,
      controlledBy: null,
      mic: 'on',
      addr: clients.get(k.ws)?.addr ?? '',
      avatar: clients.get(k.ws)?.avatar ?? null,
      profilePort: clients.get(k.ws)?.profilePort ?? 0,
      rtt: null,
    };
    members.set(m.id, m);
    const st = clients.get(k.ws);
    if (st) st.memberId = m.id;
    send(k.ws, { type: 'knock-result', accepted: true });
    send(k.ws, { type: 'joined', memberId: m.id, resumeToken: m.resumeToken });
    sendHistory(k.ws);
  };

  // ── 0.5.0: chat ────────────────────────────────────────────────────────────
  const historyMax = opts.chatHistoryMax ?? CHAT_HISTORY_MAX;
  const chat: ChatMessage[] = [];

  /** Manda o histórico em pedaços que cabem numa mensagem (~48 KB cada). */
  const sendHistory = (ws: WebSocket): void => {
    let batch: ChatMessage[] = [];
    let bytes = 0;
    let first = true;
    const flush = () => {
      send(ws, { type: 'chat-history', first, messages: batch });
      first = false;
      batch = [];
      bytes = 0;
    };
    for (const m of chat) {
      const size = JSON.stringify(m).length;
      if (batch.length > 0 && (bytes + size > 48_000 || batch.length >= 100)) flush();
      batch.push(m);
      bytes += size;
    }
    if (batch.length > 0 || first) flush();
  };

  /** Avisa todo mundo da sala (o dono pelo callback). */
  const broadcastChat = (msg: ServerMessage, except?: string): void => {
    for (const m of members.values()) {
      if (m.id === except) continue;
      if (m.isOwner) opts.onOwnerChat?.(msg);
      else if (m.ws) send(m.ws, msg);
    }
  };
  const chatError = (who: string, message: string, cid?: string): void => {
    const msg: ServerMessage = { type: 'chat-error', message, ...(cid ? { cid } : {}) };
    const m = members.get(who);
    if (!m) return;
    if (m.isOwner) opts.onOwnerChat?.(msg);
    else if (m.ws) send(m.ws, msg);
  };
  const validMentions = (ids: string[]): string[] =>
    [...new Set(ids)].filter((id) => members.has(id));

  const handleChat = (who: string, a: ChatAction): void => {
    const me = members.get(who);
    if (!me) return;
    switch (a.type) {
      case 'chat-typing':
        broadcastChat({ type: 'chat-typing', from: who }, who);
        return;
      case 'chat-send': {
        const files: ChatFile[] = [];
        for (const id of [...new Set(a.files)]) {
          const f = opts.chatFiles?.take(id, who) ?? null;
          if (!f) {
            chatError(who, 'Um dos arquivos não chegou na sala. Tente mandar de novo.', a.cid);
            return;
          }
          files.push(f);
        }
        if (a.text.trim().length === 0 && files.length === 0) return;
        const orig = a.replyTo ? chat.find((x) => x.id === a.replyTo) : undefined;
        const message: ChatMessage = {
          id: newId(),
          from: who,
          name: me.name,
          at: Date.now(),
          text: a.text,
          files,
          mentions: validMentions(a.mentions),
          reply: orig
            ? {
                id: orig.id,
                name: orig.name,
                text: orig.deleted ? '' : quoteText(orig.text),
                files: orig.deleted ? 0 : orig.files.length,
              }
            : null,
          reactions: [],
          edited: false,
          deleted: false,
        };
        chat.push(message);
        while (chat.length > historyMax) {
          const old = chat.shift();
          if (old && old.files.length > 0) opts.chatFiles?.drop(old.files.map((f) => f.id));
        }
        broadcastChat({ type: 'chat-upsert', message, cid: a.cid });
        return;
      }
      case 'chat-edit': {
        const m = chat.find((x) => x.id === a.id);
        if (!m || m.from !== who || m.deleted) return;
        if (a.text.trim().length === 0 && m.files.length === 0) return;
        if (m.text === a.text) return;
        m.text = a.text;
        m.mentions = validMentions(a.mentions);
        m.edited = true;
        broadcastChat({ type: 'chat-upsert', message: m });
        return;
      }
      case 'chat-delete': {
        const m = chat.find((x) => x.id === a.id);
        if (!m || m.from !== who || m.deleted) return;
        if (m.files.length > 0) opts.chatFiles?.drop(m.files.map((f) => f.id));
        m.deleted = true;
        m.text = '';
        m.files = [];
        m.mentions = [];
        m.reactions = [];
        m.reply = null;
        broadcastChat({ type: 'chat-upsert', message: m });
        return;
      }
      case 'chat-react': {
        const m = chat.find((x) => x.id === a.id);
        if (!m || m.deleted) return;
        const r = m.reactions.find((x) => x.emoji === a.emoji);
        if (a.on) {
          if (r) {
            if (r.by.includes(who)) return;
            r.by.push(who);
          } else {
            if (m.reactions.length >= CHAT_REACTIONS_MAX) return;
            m.reactions.push({ emoji: a.emoji, by: [who] });
          }
        } else {
          if (!r || !r.by.includes(who)) return;
          r.by = r.by.filter((x) => x !== who);
          if (r.by.length === 0) m.reactions = m.reactions.filter((x) => x !== r);
        }
        broadcastChat({ type: 'chat-upsert', message: m });
        return;
      }
    }
  };

  wss.on('connection', (ws, req) => {
    if (closed || clients.size >= maxConnections) {
      ws.close(1013, 'busy');
      return;
    }
    const state: ClientState = {
      sessionId: null,
      displayName: null,
      alive: true,
      windowStart: Date.now(),
      messagesInWindow: 0,
      knockId: null,
      memberId: null,
      addr: (req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''),
      avatar: null,
      profilePort: 0,
    };
    clients.set(ws, state);

    ws.on('pong', () => {
      state.alive = true;
    });

    ws.on('message', (data, isBinary) => {
      try {
        // Limite de frequência por conexão.
        const now = Date.now();
        if (now - state.windowStart >= 1000) {
          state.windowStart = now;
          state.messagesInWindow = 0;
        }
        state.messagesInWindow += 1;
        if (state.messagesInWindow > maxPerSecond) {
          log.warn('[sala] conexão encerrada por excesso de mensagens');
          ws.close(1008, 'rate limit');
          return;
        }

        if (isBinary) {
          sendError(ws, 'invalid_message', 'Mensagens binárias não são aceitas');
          return;
        }
        const parsed = parseClientMessage(data.toString());
        if (!parsed.ok) {
          sendError(ws, parsed.code, parsed.detail);
          return;
        }
        const msg = parsed.value;

        if (msg.type !== 'hello' && !state.sessionId) {
          sendError(ws, 'not_identified', 'Apresente-se primeiro (hello)');
          return;
        }

        switch (msg.type) {
          case 'hello': {
            if (state.sessionId) {
              sendError(ws, 'already_identified', 'Conexão já identificada');
              return;
            }
            if (!isCompatibleProtocol(msg.protocolVersion)) {
              sendError(
                ws,
                'incompatible_version',
                `Versões diferentes do Trickster (sua: ${msg.protocolVersion}, sala: ${PROTOCOL_VERSION}). Atualizem para a mesma versão.`,
              );
              ws.close(1008, 'incompatible version');
              return;
            }
            state.sessionId = newId(16);
            state.displayName = msg.displayName;
            state.avatar = msg.avatar ?? null;
            state.profilePort = msg.profilePort ?? 0;
            send(ws, {
              type: 'welcome',
              protocolVersion: PROTOCOL_VERSION,
              serverVersion: opts.serverVersion,
              sessionId: state.sessionId,
              room: {
                name: roomName,
                ownerName: owner.name,
                count: members.size,
                max: MAX_ROOM_PARTICIPANTS,
              },
            });
            // Volta depois de uma queda: recupera o lugar sem bater de novo.
            if (msg.resumeToken) {
              const m = [...members.values()].find(
                (x) => !x.isOwner && x.resumeToken === msg.resumeToken,
              );
              if (m) {
                if (m.lostTimer) clearTimeout(m.lostTimer);
                m.lostTimer = null;
                if (m.ws && m.ws !== ws) {
                  const old = clients.get(m.ws);
                  if (old) old.memberId = null;
                  m.ws.terminate();
                }
                m.ws = ws;
                m.avatar = state.avatar;
                m.profilePort = state.profilePort;
                state.memberId = m.id;
                send(ws, { type: 'joined', memberId: m.id, resumeToken: m.resumeToken });
                sendHistory(ws);
                broadcastState();
              }
            }
            return;
          }
          case 'ping': {
            send(ws, { type: 'pong', t: msg.t });
            const m = state.memberId ? members.get(state.memberId) : undefined;
            if (m && msg.rtt !== undefined) {
              // Só avisa a sala quando muda de verdade (evita mandar a lista a cada ping).
              const before = m.rtt;
              m.rtt = msg.rtt;
              if (
                before === null ||
                Math.abs(before - msg.rtt) >= 20 ||
                rttLevel(before) !== rttLevel(msg.rtt)
              ) {
                broadcastState();
              }
            }
            return;
          }
          case 'chat-send':
          case 'chat-edit':
          case 'chat-delete':
          case 'chat-react':
          case 'chat-typing': {
            if (!state.memberId) {
              sendError(ws, 'not_member', 'Entre na sala primeiro');
              return;
            }
            handleChat(state.memberId, msg);
            return;
          }
          case 'knock': {
            if (state.memberId || state.knockId) return; // já está dentro ou já bateu
            if (members.size >= MAX_ROOM_PARTICIPANTS) {
              send(ws, { type: 'knock-result', accepted: false, reason: 'full' });
              return;
            }
            const id = newId();
            // Sala aberta (D-125): entra direto. Só quem o dono removeu precisa bater na porta.
            if (!removedAddrs.has(state.addr)) {
              admit({ id, name: state.displayName ?? '?', ws, timer: null });
              broadcastState();
              return;
            }
            const timer = setTimeout(() => {
              if (removeKnock(id)) {
                send(ws, { type: 'knock-result', accepted: false, reason: 'timeout' });
                onChange();
              }
            }, knockTimeoutMs);
            timer.unref();
            knocks.set(id, { id, name: state.displayName ?? '?', ws, timer });
            state.knockId = id;
            send(ws, { type: 'knock-pending' });
            onChange();
            return;
          }
          case 'cancel-knock': {
            if (state.knockId && removeKnock(state.knockId)) onChange();
            return;
          }
          case 'share-state': {
            const m = state.memberId ? members.get(state.memberId) : undefined;
            if (!m) {
              sendError(ws, 'not_member', 'Entre na sala primeiro');
              return;
            }
            m.sharing = msg.sharing;
            m.shareLabel = msg.sharing ? msg.label : undefined;
            m.shareScreen = msg.sharing && msg.screen === true;
            m.controlledBy = validController(m, msg.sharing, msg.controller);
            broadcastState();
            return;
          }
          case 'mic-state': {
            const m = state.memberId ? members.get(state.memberId) : undefined;
            if (!m) {
              sendError(ws, 'not_member', 'Entre na sala primeiro');
              return;
            }
            if (m.mic !== msg.mic) {
              m.mic = msg.mic;
              broadcastState();
            }
            return;
          }
          case 'profile': {
            state.avatar = msg.avatar;
            const m = state.memberId ? members.get(state.memberId) : undefined;
            if (m && JSON.stringify(m.avatar) !== JSON.stringify(msg.avatar)) {
              m.avatar = msg.avatar;
              broadcastState();
            }
            return;
          }
          case 'signal': {
            if (!state.memberId) {
              sendError(ws, 'not_member', 'Entre na sala primeiro');
              return;
            }
            relaySignal(state.memberId, msg.to, msg.data);
            return;
          }
          case 'leave': {
            if (state.knockId) {
              removeKnock(state.knockId);
              onChange();
            }
            if (state.memberId) {
              removeMember(state.memberId);
              broadcastState();
            }
            return;
          }
        }
      } catch (err) {
        log.error('[sala] erro ao tratar mensagem', err);
        sendError(ws, 'server_error', 'Erro interno');
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
      if (closed) return;
      if (state.knockId) {
        removeKnock(state.knockId);
        onChange();
      }
      const m = state.memberId ? members.get(state.memberId) : undefined;
      if (m && m.ws === ws) {
        // Guarda o lugar por um tempo: pode ser só uma queda rápida.
        // A transmissão cai junto (quem assistia perde o vídeo); ao voltar, avisa de novo.
        m.ws = null;
        m.sharing = false;
        m.shareLabel = undefined;
        m.shareScreen = false;
        m.controlledBy = null;
        m.lostTimer = setTimeout(() => {
          removeMember(m.id);
          broadcastState();
        }, reconnectWindowMs);
        m.lostTimer.unref();
        broadcastState();
      }
    });
    ws.on('error', (err) => {
      log.warn('[sala] erro de conexão', err.message);
    });
  });

  // Derruba conexões que pararam de responder.
  const heartbeat = setInterval(() => {
    for (const [ws, state] of clients) {
      if (!state.alive) {
        ws.terminate();
        continue;
      }
      state.alive = false;
      ws.ping();
    }
  }, heartbeatMs);
  heartbeat.unref();

  const address = wss.address() as AddressInfo;
  log.info(`[sala] escutando em ${address.address}:${address.port}`);

  return {
    host: address.address,
    port: address.port,
    ownerId: owner.id,
    connectionCount: () => clients.size,
    snapshot: () => ({
      name: roomName,
      ownerId: owner.id,
      members: memberList(),
      knocks: [...knocks.values()].map((k) => ({ id: k.id, name: k.name })),
    }),
    answerKnock: (id, accept) => {
      const k = removeKnock(id);
      if (!k) return false;
      if (accept) {
        // Aceito pelo dono: volta a entrar direto (até ser removido de novo).
        removedAddrs.delete(clients.get(k.ws)?.addr ?? '');
        admit(k);
        broadcastState();
      } else {
        send(k.ws, { type: 'knock-result', accepted: false, reason: 'refused' });
        onChange();
      }
      return true;
    },
    removeMember: (id) => {
      const m = members.get(id);
      if (!m || m.isOwner) return false;
      if (m.addr) removedAddrs.add(m.addr);
      const ws = m.ws;
      removeMember(id);
      if (ws) {
        send(ws, { type: 'room-closed', reason: 'removed' });
        setTimeout(() => ws.close(1000, 'removed'), 50).unref();
      }
      log.info('[sala] o dono removeu alguém');
      broadcastState();
      return true;
    },
    rename: (name) => {
      roomName = name;
      broadcastState();
    },
    setOwnerSharing: (sharing, label, extra) => {
      owner.sharing = sharing;
      owner.shareLabel = sharing ? label : undefined;
      owner.shareScreen = sharing && extra?.screen === true;
      owner.controlledBy = validController(owner, sharing, extra?.controller);
      broadcastState();
    },
    setOwnerMic: (mic) => {
      if (owner.mic === mic) return;
      owner.mic = mic;
      broadcastState();
    },
    setOwnerAvatar: (avatar) => {
      if (JSON.stringify(owner.avatar) === JSON.stringify(avatar)) return;
      owner.avatar = avatar;
      broadcastState();
    },
    sendOwnerSignal: (to, data) => relaySignal(owner.id, to, data),
    ownerChat: (action) => {
      if (!closed) handleChat(owner.id, action);
    },
    chatHistory: () => chat.map((m) => structuredClone(m)),
    memberByToken: (token) => {
      if (!/^[a-f0-9]{32}$/.test(token)) return null;
      for (const m of members.values()) if (!m.isOwner && m.resumeToken === token) return m.id;
      return null;
    },
    close: async (reason = 'owner_left') => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      for (const k of knocks.values()) {
        if (k.timer) clearTimeout(k.timer);
        send(k.ws, { type: 'knock-result', accepted: false, reason: 'closed' });
      }
      knocks.clear();
      for (const m of members.values()) {
        if (m.lostTimer) clearTimeout(m.lostTimer);
        if (m.ws) send(m.ws, { type: 'room-closed', reason });
      }
      // Dá um instante para as mensagens saírem antes de cortar.
      await new Promise((r) => setTimeout(r, 50));
      for (const ws of clients.keys()) ws.terminate();
      clients.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

/** Nome antigo (Etapa 2), mantido para o Laboratório e testes antigos. */
export const startSignalingServer = startRoomServer;
