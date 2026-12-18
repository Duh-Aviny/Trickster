import WebSocket from 'ws';
import {
  MAX_SIGNALING_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  RECONNECT_WINDOW_MS,
  parseServerMessage,
  type ClientMessage,
  type KnockResultReason,
  type Member,
  type AvatarMeta,
  type ChatAction,
  type ChatMessage,
  type MicState,
  type RoomClosedReason,
  type RoomInfo,
  type SignalData,
} from '@tf/protocol';
import type { Logger } from '../logger';

/**
 * Lado de quem ENTRA numa sala: conecta no servidor do dono, bate na porta, recebe a lista
 * de participantes e, se a conexão cair, tenta voltar por até 15 s (com o resumeToken,
 * sem precisar bater de novo).
 */

export type RoomClientEvent =
  | { type: 'welcome'; room: RoomInfo }
  | { type: 'knock-pending' }
  | { type: 'knock-result'; accepted: boolean; reason?: KnockResultReason }
  | { type: 'joined'; memberId: string }
  | { type: 'room-state'; name: string; members: Member[] }
  | { type: 'reconnecting' }
  | { type: 'room-closed'; reason: RoomClosedReason }
  | { type: 'signal'; from: string; data: SignalData }
  // 0.5.0: chat
  | { type: 'chat-history'; first: boolean; messages: ChatMessage[] }
  | { type: 'chat-upsert'; message: ChatMessage; cid?: string }
  | { type: 'chat-typing'; from: string }
  | { type: 'chat-error'; message: string; cid?: string }
  /** Fim da conexão. 'lost' = caiu e não voltou; 'unreachable' = nem conectou. */
  | { type: 'ended'; reason: 'left' | 'lost' | 'unreachable' | 'incompatible'; detail?: string };

export interface RoomClientOptions {
  host: string;
  port: number;
  displayName: string;
  appVersion: string;
  log: Logger;
  /** Minha foto e a porta onde eu a entrego (0.4.8). Lido a cada conexão. */
  getProfile?: () => { avatar: AvatarMeta | null; profilePort: number };
  onEvent: (e: RoomClientEvent) => void;
  /** Bater na porta assim que a sala responder. */
  autoKnock?: boolean;
  reconnectWindowMs?: number;
  retryDelayMs?: number;
  connectTimeoutMs?: number;
  pingEveryMs?: number;
}

export class RoomClient {
  private ws: WebSocket | null = null;
  private memberId: string | null = null;
  private resumeToken: string | null = null;
  private finished = false;
  private lostSince: number | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private lastPong = Date.now();
  /** 0.5.0: último atraso medido até o dono (vai no próximo ping, para o sinal de conexão). */
  private rtt: number | null = null;

  constructor(private readonly opts: RoomClientOptions) {}

  get isMember(): boolean {
    return this.memberId !== null;
  }

  /** Senha de volta (também abre o balcão de arquivos do chat do dono). */
  get token(): string | null {
    return this.memberId ? this.resumeToken : null;
  }

  connect(): void {
    if (this.finished) return;
    const { host, port } = this.opts;
    const ws = new WebSocket(`ws://${host}:${port}`, {
      // 0.5.0: o histórico do chat chega em pedaços de até ~48 KB; folga para o que vier do dono.
      maxPayload: MAX_SIGNALING_MESSAGE_BYTES * 16,
      handshakeTimeout: this.opts.connectTimeoutMs ?? 4_000,
      perMessageDeflate: false,
    });
    this.ws = ws;

    ws.on('open', () => {
      this.lastPong = Date.now();
      this.send({
        type: 'hello',
        protocolVersion: PROTOCOL_VERSION,
        appVersion: this.opts.appVersion.slice(0, 32),
        displayName: this.opts.displayName,
        ...(this.resumeToken ? { resumeToken: this.resumeToken } : {}),
        ...this.profileHello(),
      });
      this.startPing();
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const parsed = parseServerMessage(data.toString());
      if (!parsed.ok) {
        this.opts.log.warn('[cliente] mensagem inválida da sala', parsed.detail);
        return;
      }
      const m = parsed.value;
      switch (m.type) {
        case 'welcome':
          if (this.resumeToken) {
            // Voltando: se o lugar não existe mais, o "joined" não vem.
            setTimeout(() => {
              if (this.lostSince !== null) this.finish('lost');
            }, 2_000).unref();
            return;
          }
          this.opts.onEvent({ type: 'welcome', room: m.room });
          if (this.opts.autoKnock) this.knock();
          return;
        case 'pong':
          this.lastPong = Date.now();
          if (m.t > 0 && m.t <= this.lastPong) this.rtt = Math.min(60_000, this.lastPong - m.t);
          return;
        case 'chat-history':
          this.opts.onEvent({ type: 'chat-history', first: m.first, messages: m.messages });
          return;
        case 'chat-upsert':
          this.opts.onEvent({
            type: 'chat-upsert',
            message: m.message,
            ...(m.cid ? { cid: m.cid } : {}),
          });
          return;
        case 'chat-typing':
          this.opts.onEvent({ type: 'chat-typing', from: m.from });
          return;
        case 'chat-error':
          this.opts.onEvent({
            type: 'chat-error',
            message: m.message,
            ...(m.cid ? { cid: m.cid } : {}),
          });
          return;
        case 'knock-pending':
          this.opts.onEvent({ type: 'knock-pending' });
          return;
        case 'knock-result':
          this.opts.onEvent({
            type: 'knock-result',
            accepted: m.accepted,
            ...(m.reason ? { reason: m.reason } : {}),
          });
          if (!m.accepted) this.finish('left');
          return;
        case 'joined':
          this.memberId = m.memberId;
          this.resumeToken = m.resumeToken;
          this.lostSince = null;
          this.opts.onEvent({ type: 'joined', memberId: m.memberId });
          return;
        case 'room-state':
          this.opts.onEvent({ type: 'room-state', name: m.name, members: m.members });
          return;
        case 'room-closed':
          this.opts.onEvent({ type: 'room-closed', reason: m.reason });
          this.finish('left');
          return;
        case 'signal':
          this.opts.onEvent({ type: 'signal', from: m.from, data: m.data });
          return;
        case 'error':
          this.opts.log.warn('[cliente] erro da sala', { code: m.code, message: m.message });
          if (m.code === 'incompatible_version') this.finish('incompatible', m.message);
          return;
      }
    });

    ws.on('error', (err) => {
      this.opts.log.warn('[cliente] erro de conexão', err.message);
    });

    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.stopPing();
      this.ws = null;
      if (this.finished) return;
      if (this.resumeToken) {
        // Era participante: tenta voltar dentro da janela de reconexão.
        const window = this.opts.reconnectWindowMs ?? RECONNECT_WINDOW_MS;
        if (this.lostSince === null) {
          this.lostSince = Date.now();
          this.opts.onEvent({ type: 'reconnecting' });
        }
        if (Date.now() - this.lostSince >= window) {
          this.finish('lost');
          return;
        }
        this.retryTimer = setTimeout(() => this.connect(), this.opts.retryDelayMs ?? 1_500);
        return;
      }
      this.finish('unreachable');
    });
  }

  knock(): void {
    this.send({ type: 'knock' });
  }

  cancelKnock(): void {
    this.send({ type: 'cancel-knock' });
    this.finish('left');
  }

  /** Avisa a sala que começou/parou de transmitir. */
  setShare(
    sharing: boolean,
    label?: string,
    extra: { screen?: boolean; controller?: string | null } = {},
  ): void {
    this.send({
      type: 'share-state',
      sharing,
      ...(sharing && label ? { label } : {}),
      ...(sharing && extra.screen ? { screen: true } : {}),
      ...(sharing && extra.controller ? { controller: extra.controller } : {}),
    });
  }

  /** Avisa a sala o estado do meu microfone. */
  /** Trocou a foto de perfil. */
  setAvatar(avatar: AvatarMeta | null): void {
    this.send({ type: 'profile', avatar });
  }

  private profileHello(): { avatar?: AvatarMeta | null; profilePort?: number } {
    const p = this.opts.getProfile?.();
    if (!p) return {};
    return { avatar: p.avatar, ...(p.profilePort > 0 ? { profilePort: p.profilePort } : {}) };
  }

  setMic(mic: MicState): void {
    this.send({ type: 'mic-state', mic });
  }

  /** Mensagem de vídeo para outra pessoa da sala. */
  sendSignal(to: string, data: SignalData): boolean {
    if (!this.memberId) return false;
    this.send({ type: 'signal', to, data });
    return true;
  }

  /** 0.5.0: chat (mandar, editar, apagar, reagir, digitando). */
  sendChat(action: ChatAction): boolean {
    if (!this.memberId || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.send(action);
    return true;
  }

  leave(): void {
    this.send({ type: 'leave' });
    this.finish('left');
  }

  /** Encerra sem avisar ninguém (ex.: programa fechando já mandou "leave"). */
  dispose(): void {
    this.finished = true;
    this.cleanup();
  }

  private finish(reason: 'left' | 'lost' | 'unreachable' | 'incompatible', detail?: string): void {
    if (this.finished) return;
    this.finished = true;
    this.cleanup();
    this.opts.onEvent({ type: 'ended', reason, ...(detail ? { detail } : {}) });
  }

  private cleanup(): void {
    this.stopPing();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      // Fecha com calma (deixa o "leave" sair) e corta se demorar.
      ws.close(1000);
      setTimeout(() => ws.terminate(), 500).unref();
    }
  }

  private send(msg: ClientMessage): void {
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  /** Percebe quando o dono some sem fechar a conexão (ex.: internet caiu). */
  private startPing(): void {
    this.stopPing();
    const every = this.opts.pingEveryMs ?? 3_000;
    this.pingTimer = setInterval(() => {
      if (Date.now() - this.lastPong > every * 3) {
        this.ws?.terminate();
        return;
      }
      this.send({
        type: 'ping',
        t: Date.now(),
        ...(this.rtt !== null && this.memberId ? { rtt: Math.round(this.rtt) } : {}),
      });
    }, every);
    this.pingTimer.unref();
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }
}
