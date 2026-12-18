import type { RoomMemberView, SignalData, ViewPrefs } from '@tf/protocol';

/**
 * Motor do vídeo (Etapa 4). Cada "sessão" é um par transmissor → espectador, com a sua
 * própria conexão WebRTC (só ida). Assim:
 * - a tela só é enviada para quem pediu para assistir;
 * - parar de assistir fecha só aquela conexão;
 * - nada de renegociar quando alguém entra ou sai.
 * As mensagens de combinação (oferta, resposta, caminhos de rede) vão pela sala.
 */

/** Limite opcional de quem transmite (altura máxima), ou null = sem limite. */
export type ShareCap = number | null;

/** Teto geral desta versão: 1080p a 60 quadros. */
export const MAX_HEIGHT = 1080;

/**
 * Velocidade do vídeo para uma resolução/quadros. 0.4.15 (D-179): ≈ 0,12 bit por pixel (era
 * 0,08 — pouco para texto e detalhe de tela), entre 2,5 e 20 Mb/s.
 */
export function bitrateFor(width: number, height: number, fps: number): number {
  return Math.round(Math.min(20_000_000, Math.max(2_500_000, width * height * fps * 0.12)));
}

/** Quanto reduzir a imagem para caber na altura pedida (1 = tamanho original). */
export function scaleFor(sourceHeight: number, maxHeight: number): number {
  if (!sourceHeight || sourceHeight <= maxHeight) return 1;
  return sourceHeight / maxHeight;
}

/**
 * Som do computador em estéreo e alta qualidade (Opus 128 kb/s) — D-113. Vale só para a
 * conexão da tela; a voz usa o padrão leve do Opus.
 */
export function withStereoOpus(sdp: string): string {
  const m = /a=rtpmap:(\d+) opus\/48000\/2/i.exec(sdp);
  if (!m) return sdp;
  const pt = m[1] ?? '';
  return sdp.replace(new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`), (line, params: string) =>
    params.includes('stereo=1')
      ? line
      : `a=fmtp:${pt} ${params};stereo=1;sprop-stereo=1;maxaveragebitrate=128000`,
  );
}

export interface RtcDeps {
  send: (to: string, data: SignalData) => Promise<boolean>;
  setShareState: (sharing: boolean, label?: string) => Promise<boolean>;
  getDisplayMedia: () => Promise<MediaStream>;
  createPeerConnection: () => RTCPeerConnection;
  /** Trilha do "som do computador" (Etapa 5), ou null se não houver. */
  getSystemAudioTrack?: () => Promise<MediaStreamTrack | null>;
  newId: () => string;
  /** Avisa a interface que algo mudou. */
  onChange: () => void;
  /** Etapa 6: chegou algo pelo canal de controle (já como objeto; validar antes de usar). */
  onControlMessage?: (peerId: string, msg: unknown) => void;
  log?: (msg: string, extra?: unknown) => void;
}

/** Números do "Detalhes" da tela grande (lidos do WebRTC a cada segundo). */
export interface WatchStats {
  connection: string;
  framesReceived: number;
  framesDecoded: number;
  width: number;
  height: number;
  /** Quadros por segundo chegando agora. */
  fps: number;
  codec: string;
  kbps: number;
  route: string;
  /** Endereços que eu ofereci / que a outra pessoa ofereceu (para o diagnóstico). */
  mine: string;
  theirs: string;
}

/** "26.0.0.11 (host)" a partir da linha de um caminho de rede. */
export function describeCandidate(candidate: string): string | null {
  const p = candidate.split(' ');
  if (p.length < 8) return null;
  const ip = p[4] ?? '?';
  const type = p[p.indexOf('typ') + 1] ?? '?';
  return `${ip} (${type})`;
}

/** Uma tela que estou assistindo (0.4.13: até 4 ao mesmo tempo). */
export interface WatchView {
  sharerId: string;
  status: 'connecting' | 'live' | 'failed';
  stream: MediaStream | null;
  /** Por que falhou (texto curto para a tela). */
  reason: string | null;
  /** Formato pedido: 'auto' (placa de vídeo primeiro) ou 'vp8' (plano B). */
  codec: 'auto' | 'vp8';
  stats: WatchStats | null;
  /** Qualidade pedida a quem transmite para esta tela. */
  prefs: ViewPrefs;
}

export interface RtcView {
  share: { label: string; cap: ShareCap; stream: MediaStream } | null;
  /** Ids de quem está assistindo a minha tela. */
  viewers: string[];
  /** Telas que estou assistindo, na ordem em que abri. */
  watching: WatchView[];
}

/** Quantas telas dá para assistir ao mesmo tempo (0.4.13). */
export const MAX_WATCH = 4;

interface OutSession {
  id: string;
  viewer: string;
  pc: RTCPeerConnection;
  pendingIce: RTCIceCandidateInit[];
  prefs: ViewPrefs;
  ch: ControlChannels | null;
}

/**
 * Etapa 6: dois canais de dados na mesma conexão do vídeo (combinados dos dois lados, sem
 * renegociar): `ctl` garantido e em ordem (cliques, teclas, avisos) e `ptr` rápido, que pode
 * perder (movimentos do mouse — o próximo substitui o perdido).
 */
interface ControlChannels {
  ctl: RTCDataChannel;
  ptr: RTCDataChannel;
}

/** Maior mensagem aceita num canal de controle. */
const CONTROL_MSG_MAX = 8_192;

const DEFAULT_PREFS: ViewPrefs = { maxHeight: MAX_HEIGHT, fps: 60 };

interface WatchSession {
  id: string;
  sharerId: string;
  prefs: ViewPrefs;
  pc: RTCPeerConnection | null;
  stream: MediaStream | null;
  status: 'connecting' | 'live' | 'failed';
  reason: string | null;
  codec: 'auto' | 'vp8';
  pendingIce: RTCIceCandidateInit[];
  startedAt: number;
  connectedAt: number | null;
  stats: WatchStats | null;
  lastBytes: number;
  lastStatsAt: number;
  mine: Set<string>;
  theirs: Set<string>;
  ch: ControlChannels | null;
}

/** Sem oferta de quem transmite depois disto: desiste. */
const OFFER_TIMEOUT_MS = 8_000;
/** Conexão que não fecha depois disto: desiste. */
const CONNECT_TIMEOUT_MS = 15_000;
/** Conectado mas sem nenhum quadro de imagem depois disto: troca para o plano B. */
const NO_FRAMES_TIMEOUT_MS = 5_000;

export const FAIL_REASONS = {
  noAnswer: 'Quem transmite não respondeu.',
  noConnect: 'Não foi possível conectar com essa tela.',
  noFrames: 'A conexão abriu, mas a imagem não chegou.',
  dropped: 'A conexão com essa tela caiu.',
} as const;

export class RtcManager {
  private myId: string | null = null;
  private myIp: string | null = null;
  private share: {
    label: string;
    cap: ShareCap;
    stream: MediaStream;
    audio: MediaStreamTrack | null;
  } | null = null;
  private viewPrefs: ViewPrefs = DEFAULT_PREFS;
  private out = new Map<string, OutSession>();
  /** Telas que estou assistindo, por quem transmite. */
  private watches = new Map<string, WatchSession>();
  private ticker: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: RtcDeps) {}

  private now(): number {
    return Date.now();
  }

  view(): RtcView {
    return {
      share: this.share
        ? { label: this.share.label, cap: this.share.cap, stream: this.share.stream }
        : null,
      viewers: [...new Set([...this.out.values()].map((s) => s.viewer))],
      watching: [...this.watches.values()].map((w) => ({
        sharerId: w.sharerId,
        status: w.status,
        stream: w.stream,
        reason: w.reason,
        codec: w.codec,
        stats: w.stats,
        prefs: w.prefs,
      })),
    };
  }

  /** Chamado a cada retrato da sala. Fecha o que perdeu o sentido (quem saiu, quem parou). */
  updateRoom(members: RoomMemberView[] | null, myIp: string | null): void {
    this.myIp = myIp;
    if (!members) {
      // Saí da sala: encerra tudo.
      this.myId = null;
      if (this.share) void this.stopShare();
      for (const id of [...this.watches.keys()]) this.closeWatch(id, false);
      return;
    }
    this.myId = members.find((m) => m.isMe)?.id ?? null;
    const present = new Set(members.filter((m) => m.connected).map((m) => m.id));
    for (const s of [...this.out.values()]) {
      if (!present.has(s.viewer)) this.closeOut(s.id, false);
    }
    for (const w of [...this.watches.values()]) {
      const sharer = members.find((m) => m.id === w.sharerId);
      if (!sharer || !sharer.sharing) this.closeWatch(w.sharerId, false);
    }
    this.deps.onChange();
  }

  // ── Transmitir ─────────────────────────────────────────────────────────────

  async startShare(label: string, cap: ShareCap = null): Promise<void> {
    if (this.share) await this.stopShare();
    const stream = await this.deps.getDisplayMedia();
    const track = stream.getVideoTracks()[0];
    if (!track) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('captura sem vídeo');
    }
    track.contentHint = 'detail';
    // A pessoa fechou a janela compartilhada ou parou pelo Windows.
    track.addEventListener('ended', () => {
      if (this.share?.stream === stream) void this.stopShare();
    });
    let audio: MediaStreamTrack | null = null;
    try {
      audio = (await this.deps.getSystemAudioTrack?.()) ?? null;
    } catch (err) {
      this.deps.log?.('transmitir: sem som do computador', String(err));
    }
    this.share = { label, cap, stream, audio };
    await this.deps.setShareState(true, label);
    this.deps.onChange();
  }

  /**
   * Troca a tela/janela transmitida sem derrubar quem assiste (0.4.13): a imagem nova entra no
   * lugar da antiga em cada conexão aberta; o som do computador continua o mesmo.
   */
  async switchShare(label: string): Promise<void> {
    const cur = this.share;
    if (!cur) {
      await this.startShare(label);
      return;
    }
    const stream = await this.deps.getDisplayMedia();
    const track = stream.getVideoTracks()[0];
    if (!track) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('captura sem vídeo');
    }
    track.contentHint = 'detail';
    track.addEventListener('ended', () => {
      if (this.share?.stream === stream) void this.stopShare();
    });
    for (const s of this.out.values()) {
      for (const sender of s.pc.getSenders()) {
        if (sender.track?.kind === 'video') {
          try {
            await sender.replaceTrack(track);
          } catch (err) {
            this.deps.log?.('trocar tela: não deu numa conexão', String(err));
          }
        }
      }
    }
    const old = cur.stream;
    this.share = { ...cur, label, stream };
    old.getVideoTracks().forEach((t) => t.stop());
    for (const s of this.out.values()) void this.applySenderParams(s);
    await this.deps.setShareState(true, label);
    this.deps.log?.('transmitir: trocou de tela', { label });
    this.deps.onChange();
  }

  async stopShare(): Promise<void> {
    const share = this.share;
    if (!share) return;
    this.share = null;
    for (const s of [...this.out.values()]) this.closeOut(s.id, true);
    share.stream.getTracks().forEach((t) => t.stop());
    await this.deps.setShareState(false);
    this.deps.onChange();
  }

  /** Limite de quem transmite (vale para todos que assistem). */
  setShareCap(cap: ShareCap): void {
    if (!this.share) return;
    this.share.cap = cap;
    for (const s of this.out.values()) void this.applySenderParams(s);
    this.deps.onChange();
  }

  /** Qualidade padrão para as próximas telas e para todas as abertas. */
  setViewPrefs(prefs: ViewPrefs): void {
    this.viewPrefs = prefs;
    for (const w of this.watches.values()) this.setWatchPrefs(w.sharerId, prefs);
    this.deps.onChange();
  }

  /** Qualidade de UMA tela (0.4.13: pelo tamanho em que ela aparece; pausada = mínima). */
  setWatchPrefs(sharerId: string, prefs: ViewPrefs): void {
    const w = this.watches.get(sharerId);
    if (!w || (w.prefs.maxHeight === prefs.maxHeight && w.prefs.fps === prefs.fps)) return;
    w.prefs = prefs;
    void this.deps.send(w.sharerId, { kind: 'prefs', session: w.id, prefs });
    this.deps.onChange();
  }

  // ── Assistir ───────────────────────────────────────────────────────────────

  /** Começa a assistir (ou tenta de novo). Falso se já há 4 telas abertas. */
  watch(sharerId: string, codec: 'auto' | 'vp8' = 'auto', prefs?: ViewPrefs): boolean {
    if (sharerId === this.myId) return false;
    // Clique duplo no "Assistir": ignora o segundo pedido.
    const cur = this.watches.get(sharerId);
    if (
      cur &&
      cur.codec === codec &&
      cur.status === 'connecting' &&
      this.now() - cur.startedAt < 1_500
    ) {
      return true;
    }
    if (!cur && this.watches.size >= MAX_WATCH) return false;
    const usePrefs = prefs ?? cur?.prefs ?? this.viewPrefs;
    if (cur) this.closeWatch(sharerId, true);
    const id = this.deps.newId();
    this.watches.set(sharerId, {
      id,
      sharerId,
      prefs: usePrefs,
      pc: null,
      stream: null,
      status: 'connecting',
      reason: null,
      codec,
      pendingIce: [],
      startedAt: this.now(),
      connectedAt: null,
      stats: null,
      lastBytes: 0,
      lastStatsAt: 0,
      mine: new Set(),
      theirs: new Set(),
      ch: null,
    });
    this.deps.log?.('assistir: pedido enviado', { codec, meuIp: this.myIp });
    void this.deps.send(sharerId, {
      kind: 'watch',
      session: id,
      prefs: usePrefs,
      ...(codec === 'vp8' ? { codec } : {}),
    });
    this.startTicker();
    this.deps.onChange();
    return true;
  }

  /**
   * Conferência a cada segundo de quem está assistindo: lê os números do vídeo e decide
   * se já está ao vivo, se precisa do plano B ou se desistiu. Pública para os testes.
   */
  async tick(now = this.now()): Promise<void> {
    for (const w of [...this.watches.values()]) await this.tickOne(w, now);
    this.deps.onChange();
  }

  private async tickOne(w: WatchSession, now: number): Promise<void> {
    if (w.status === 'failed') return;
    if (w.pc) w.stats = await this.readStats(w, now);
    if (this.watches.get(w.sharerId) !== w) return;
    const decoded = w.stats?.framesDecoded ?? 0;
    const connected = w.pc?.connectionState === 'connected';
    if (connected && w.connectedAt === null) {
      w.connectedAt = now;
      this.deps.log?.('assistir: conectado', w.stats);
    }
    if (connected && decoded > 0) {
      if (w.status !== 'live') this.deps.log?.('assistir: imagem chegando', w.stats);
      w.status = 'live';
    } else if (!w.pc && now - w.startedAt > OFFER_TIMEOUT_MS) {
      this.fail(w, FAIL_REASONS.noAnswer);
    } else if (!connected && now - w.startedAt > CONNECT_TIMEOUT_MS) {
      this.fail(w, FAIL_REASONS.noConnect);
    } else if (
      connected &&
      decoded === 0 &&
      w.connectedAt !== null &&
      now - w.connectedAt > NO_FRAMES_TIMEOUT_MS
    ) {
      if (w.codec === 'auto') {
        // Plano B: pede de novo num formato sem a placa de vídeo.
        this.deps.log?.('assistir: sem imagem, tentando o plano B (VP8)', w.stats);
        this.watch(w.sharerId, 'vp8', w.prefs);
        return;
      }
      this.fail(w, FAIL_REASONS.noFrames);
    }
  }

  private fail(w: WatchSession, reason: string): void {
    w.status = 'failed';
    w.reason = reason;
    this.deps.log?.(`assistir: falhou — ${reason}`, {
      ...w.stats,
      meusCaminhos: [...w.mine],
      caminhosDele: [...w.theirs],
    });
  }

  private startTicker(): void {
    if (this.ticker || typeof setInterval === 'undefined') return;
    this.ticker = setInterval(() => void this.tick(), 1_000);
  }

  private stopTicker(): void {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
  }

  private async readStats(w: WatchSession, now: number): Promise<WatchStats> {
    const pc = w.pc;
    const out: WatchStats = {
      connection: pc?.connectionState ?? 'nova',
      framesReceived: 0,
      framesDecoded: 0,
      width: 0,
      height: 0,
      fps: 0,
      codec: '—',
      kbps: 0,
      route: '—',
      mine: [...w.mine].join(', ') || '—',
      theirs: [...w.theirs].join(', ') || '—',
    };
    if (!pc || typeof pc.getStats !== 'function') return out;
    try {
      const report = await pc.getStats();
      const byId = new Map<string, Record<string, unknown>>();
      report.forEach((v: Record<string, unknown>) => byId.set(String(v['id']), v));
      let bytes = 0;
      for (const v of byId.values()) {
        if (v['type'] === 'inbound-rtp' && v['kind'] === 'video') {
          out.framesReceived = Number(v['framesReceived'] ?? 0);
          out.framesDecoded = Number(v['framesDecoded'] ?? 0);
          out.width = Number(v['frameWidth'] ?? 0);
          out.height = Number(v['frameHeight'] ?? 0);
          out.fps = Math.round(Number(v['framesPerSecond'] ?? 0));
          bytes = Number(v['bytesReceived'] ?? 0);
          const codec = byId.get(String(v['codecId']));
          if (codec) out.codec = String(codec['mimeType'] ?? '—').replace('video/', '');
        }
        if (
          v['type'] === 'candidate-pair' &&
          (v['nominated'] || v['selected']) &&
          v['state'] === 'succeeded'
        ) {
          const local = byId.get(String(v['localCandidateId']));
          const remote = byId.get(String(v['remoteCandidateId']));
          out.route = `${String(local?.['address'] ?? local?.['ip'] ?? '?')} → ${String(remote?.['address'] ?? remote?.['ip'] ?? '?')}`;
        }
      }
      if (w.lastStatsAt > 0 && now > w.lastStatsAt) {
        out.kbps = Math.max(0, Math.round(((bytes - w.lastBytes) * 8) / (now - w.lastStatsAt)));
      }
      w.lastBytes = bytes;
      w.lastStatsAt = now;
    } catch {
      // sem números desta vez
    }
    return out;
  }

  /** Para de assistir uma tela (sem id: todas). */
  unwatch(sharerId?: string): void {
    if (sharerId) this.closeWatch(sharerId, true);
    else for (const id of [...this.watches.keys()]) this.closeWatch(id, true);
    this.deps.onChange();
  }

  // ── Mensagens vindas da sala ───────────────────────────────────────────────

  async onSignal(from: string, data: SignalData): Promise<void> {
    try {
      switch (data.kind) {
        case 'watch':
          await this.onWatchRequest(
            from,
            data.session,
            data.codec ?? 'auto',
            data.prefs ?? DEFAULT_PREFS,
          );
          break;
        case 'prefs': {
          const s = this.out.get(data.session);
          if (!s || s.viewer !== from) return;
          s.prefs = data.prefs;
          this.deps.log?.('transmitir: qualidade pedida mudou', data.prefs);
          await this.applySenderParams(s);
          break;
        }
        case 'offer': {
          const w = this.watches.get(from);
          if (!w || w.id !== data.session) return;
          const pc = this.deps.createPeerConnection();
          w.pc = pc;
          w.ch = this.openChannels(pc, from);
          pc.ontrack = (ev) => {
            if (this.watches.get(from) !== w) return;
            w.stream = ev.streams[0] ?? new MediaStream([ev.track]);
            this.deps.onChange();
          };
          pc.onicecandidate = (ev) => {
            const d = ev.candidate ? describeCandidate(ev.candidate.candidate) : null;
            if (d) w.mine.add(d);
            this.sendIce(from, w.id, ev.candidate);
          };
          pc.onconnectionstatechange = () => {
            if (this.watches.get(from) !== w) return;
            this.deps.log?.(`assistir: conexão ${pc.connectionState}`);
            if (pc.connectionState === 'failed') this.fail(w, FAIL_REASONS.dropped);
            this.deps.onChange();
          };
          await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
          await this.flushIce(pc, w.pendingIce);
          const answer = await pc.createAnswer();
          const sdp = withStereoOpus(answer.sdp ?? '');
          await pc.setLocalDescription({ type: 'answer', sdp });
          await this.deps.send(from, { kind: 'answer', session: w.id, sdp });
          break;
        }
        case 'answer': {
          const s = this.out.get(data.session);
          if (!s || s.viewer !== from) return;
          await s.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
          await this.flushIce(s.pc, s.pendingIce);
          await this.applySenderParams(s);
          break;
        }
        case 'ice': {
          const wf = this.watches.get(from);
          const w = wf && wf.id === data.session ? wf : null;
          if (w) {
            const d = describeCandidate(data.candidate.candidate);
            if (d) w.theirs.add(d);
          }
          const s = this.out.get(data.session);
          const pc = s && s.viewer === from ? s.pc : w ? w.pc : undefined;
          const queue = s && s.viewer === from ? s.pendingIce : w ? w.pendingIce : null;
          if (!queue) return;
          if (pc?.remoteDescription) await pc.addIceCandidate(data.candidate);
          else queue.push(data.candidate);
          break;
        }
        case 'bye': {
          if (this.out.has(data.session) && this.out.get(data.session)?.viewer === from) {
            this.closeOut(data.session, false);
          } else if (this.watches.get(from)?.id === data.session) {
            this.closeWatch(from, false);
          }
          break;
        }
      }
    } catch (err) {
      this.deps.log?.('erro no vídeo', String(err));
      const w = this.watches.get(from);
      if (w && 'session' in data && w.id === data.session) w.status = 'failed';
    }
    this.deps.onChange();
  }

  private async onWatchRequest(
    viewer: string,
    session: string,
    codec: 'auto' | 'vp8',
    prefs: ViewPrefs,
  ): Promise<void> {
    const share = this.share;
    const track = share?.stream.getVideoTracks()[0];
    if (!share || !track || track.readyState === 'ended') {
      await this.deps.send(viewer, { kind: 'bye', session });
      return;
    }
    // Uma sessão por espectador: se ele pediu de novo, fecha a antiga.
    for (const s of [...this.out.values()]) if (s.viewer === viewer) this.closeOut(s.id, false);

    const pc = this.deps.createPeerConnection();
    const s: OutSession = { id: session, viewer, pc, pendingIce: [], prefs, ch: null };
    s.ch = this.openChannels(pc, viewer);
    this.out.set(session, s);
    const tr = pc.addTransceiver(track, { direction: 'sendonly', streams: [share.stream] });
    preferCodec(tr, codec === 'vp8' ? 'video/vp8' : 'video/h264');
    // Som do computador junto, no mesmo "pacote" da imagem (fica sincronizado com ela).
    if (share.audio) {
      pc.addTransceiver(share.audio, { direction: 'sendonly', streams: [share.stream] });
    }
    this.deps.log?.('transmitir: alguém pediu para assistir', { codec, prefs });
    const offered = new Set<string>();
    pc.onicecandidate = (ev) => {
      const d = ev.candidate ? describeCandidate(ev.candidate.candidate) : null;
      if (d) offered.add(d);
      this.sendIce(viewer, session, ev.candidate);
    };
    pc.onconnectionstatechange = () => {
      this.deps.log?.(`transmitir: conexão ${pc.connectionState}`, { meusCaminhos: [...offered] });
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (this.out.get(session) === s) this.closeOut(session, false);
        this.deps.onChange();
      }
    };
    const offer = await pc.createOffer();
    const sdp = withStereoOpus(offer.sdp ?? '');
    await pc.setLocalDescription({ type: 'offer', sdp });
    await this.deps.send(viewer, { kind: 'offer', session, sdp });
  }

  /** Cria os canais de controle desta conexão (antes da oferta, dos dois lados). */
  private openChannels(pc: RTCPeerConnection, peerId: string): ControlChannels | null {
    if (typeof pc.createDataChannel !== 'function') return null;
    try {
      const ctl = pc.createDataChannel('tf-ctl', { negotiated: true, id: 0, ordered: true });
      const ptr = pc.createDataChannel('tf-ptr', {
        negotiated: true,
        id: 1,
        ordered: false,
        maxRetransmits: 0,
      });
      const onMessage = (ev: MessageEvent) => {
        if (typeof ev.data !== 'string' || ev.data.length > CONTROL_MSG_MAX) return;
        let msg: unknown;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        this.deps.onControlMessage?.(peerId, msg);
      };
      ctl.onmessage = onMessage;
      ptr.onmessage = onMessage;
      return { ctl, ptr };
    } catch (err) {
      this.deps.log?.('canais de controle indisponíveis', String(err));
      return null;
    }
  }

  /**
   * Etapa 6: manda algo pelo canal de controle para quem me assiste ou para quem eu assisto.
   * `lossy` = canal rápido (movimentos). Devolve false se o canal não está aberto.
   */
  sendControl(peerId: string, msg: object, lossy = false): boolean {
    let ch: ControlChannels | null = null;
    for (const s of this.out.values()) if (s.viewer === peerId) ch = s.ch;
    if (!ch) ch = this.watches.get(peerId)?.ch ?? null;
    const dc = ch ? (lossy ? ch.ptr : ch.ctl) : null;
    if (!dc || dc.readyState !== 'open') return false;
    try {
      dc.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Manda todos os caminhos de rede (Radmin, rede de casa…). Na 0.3.0 só o do Radmin era
   * enviado e, no Windows, a conexão não fechava (tela preta) — ver D-095.
   */
  private sendIce(to: string, session: string, c: RTCIceCandidate | null): void {
    if (!c) return;
    void this.deps.send(to, {
      kind: 'ice',
      session,
      candidate: {
        candidate: c.candidate,
        sdpMid: c.sdpMid ?? null,
        sdpMLineIndex: c.sdpMLineIndex ?? null,
      },
    });
  }

  private async flushIce(pc: RTCPeerConnection, queue: RTCIceCandidateInit[]): Promise<void> {
    for (const c of queue.splice(0)) await pc.addIceCandidate(c);
  }

  /**
   * Ajusta o que vai para UM espectador: altura (o que ele pediu, respeitando o limite de quem
   * transmite e o teto de 1080p), quadros (30/60) e velocidade compatível.
   */
  private async applySenderParams(s: OutSession): Promise<void> {
    const track = this.share?.stream.getVideoTracks()[0];
    const settings = track?.getSettings?.() ?? {};
    const srcW = settings.width ?? 1920;
    const srcH = settings.height ?? 1080;
    const cap = this.share?.cap ?? null;
    const maxH = Math.min(s.prefs.maxHeight, MAX_HEIGHT, cap ?? MAX_HEIGHT);
    const scale = scaleFor(srcH, maxH);
    const outW = Math.round(srcW / scale);
    const outH = Math.round(srcH / scale);
    for (const sender of s.pc.getSenders()) {
      if (!sender.track) continue;
      try {
        const p = sender.getParameters();
        // 0.4.15: com a rede apertada, segura a nitidez e baixa os quadros primeiro.
        p.degradationPreference = 'maintain-resolution';
        for (const e of p.encodings ?? []) {
          e.scaleResolutionDownBy = scale;
          e.maxFramerate = s.prefs.fps;
          e.maxBitrate = bitrateFor(outW, outH, s.prefs.fps);
        }
        await sender.setParameters(p);
      } catch (err) {
        this.deps.log?.('não foi possível ajustar a qualidade', String(err));
      }
    }
  }

  private closeOut(session: string, notify: boolean): void {
    const s = this.out.get(session);
    if (!s) return;
    this.out.delete(session);
    if (notify) void this.deps.send(s.viewer, { kind: 'bye', session });
    s.pc.close();
  }

  private closeWatch(sharerId: string, notify: boolean): void {
    const w = this.watches.get(sharerId);
    if (!w) return;
    this.watches.delete(sharerId);
    if (this.watches.size === 0) this.stopTicker();
    if (notify) void this.deps.send(w.sharerId, { kind: 'bye', session: w.id });
    w.pc?.close();
  }
}

/** Coloca um formato na frente (H.264 = placa de vídeo; VP8 = plano B); mantém os outros. */
function preferCodec(tr: RTCRtpTransceiver, mime: 'video/h264' | 'video/vp8'): void {
  try {
    const caps = RTCRtpSender.getCapabilities?.('video');
    if (!caps || typeof tr.setCodecPreferences !== 'function') return;
    const first = caps.codecs.filter((c) => c.mimeType.toLowerCase() === mime);
    const rest = caps.codecs.filter((c) => c.mimeType.toLowerCase() !== mime);
    if (first.length > 0) tr.setCodecPreferences([...first, ...rest]);
  } catch {
    // sem preferência: o navegador escolhe
  }
}
