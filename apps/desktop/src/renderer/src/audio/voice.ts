import type { MicState, RoomMemberView, SignalData } from '@tf/protocol';
import type { Meter } from './hub';

/**
 * Voz entre as pessoas da sala (Etapa 5).
 * - Uma conexão WebRTC por par de pessoas (malha); quem tem o id menor oferece.
 * - O microfone só existe enquanto a pessoa está numa sala (ou testando nas Configurações).
 * - Detecção de voz: o microfone só manda som quando o volume passa da sensibilidade
 *   escolhida (com uma "cauda" de 400 ms para não cortar o fim das palavras).
 * - Anti-eco sempre ligado; tirar chiado / igualar volume só se a pessoa ligar (D-112).
 * - A voz dos outros toca por elementos <audio> (o anti-eco do Chromium só funciona assim).
 */

export interface MicOptions {
  deviceId: string | null;
  noiseReduction: boolean;
}

export interface VoiceDeps {
  send: (to: string, data: SignalData) => Promise<boolean>;
  createPeerConnection: () => RTCPeerConnection;
  newId: () => string;
  getMic: (opts: MicOptions) => Promise<MediaStream>;
  meter: (stream: MediaStream) => Meter;
  onChange: () => void;
  log?: (msg: string, extra?: unknown) => void;
  now?: () => number;
}

export interface VoicePeerView {
  id: string;
  stream: MediaStream | null;
  speaking: boolean;
  connected: boolean;
}

export interface VoiceView {
  inRoom: boolean;
  mic: MicState;
  /** Por que o microfone não funciona (texto curto), ou null. */
  micError: string | null;
  /** Estou falando agora (passou da sensibilidade e o microfone está ligado). */
  speaking: boolean;
  /** Volume do meu microfone agora (dB), para o medidor das Configurações. */
  micDb: number;
  /** Microfone ligado mas em silêncio absoluto há um tempo (desligado/fio solto). D-130. */
  micSilent: boolean;
  peers: VoicePeerView[];
}

interface Peer {
  id: string;
  session: string;
  pc: RTCPeerConnection;
  pendingIce: RTCIceCandidateInit[];
  stream: MediaStream | null;
  meter: Meter | null;
  speaking: boolean;
  lastLoud: number;
  createdAt: number;
}

export const MIC_ERRORS = {
  denied:
    'O Windows não deixou usar o microfone. Veja Configurações do Windows → Privacidade → Microfone.',
  missing: 'Nenhum microfone encontrado.',
  other: 'Não foi possível ligar o microfone.',
} as const;

/** Abaixo disto é silêncio absoluto (um microfone de verdade sempre capta um chiadinho). */
const DEAD_SILENCE_DB = -90;
/** Silêncio absoluto por este tempo → "microfone sem som". */
const DEAD_SILENCE_MS = 10_000;
/** "Cauda" da detecção de voz. */
const HANGOVER_MS = 400;
/** Volume a partir do qual a voz de um amigo acende o anel. */
const REMOTE_SPEAKING_DB = -50;
/** Conexão que não fecha depois disto: começa de novo. */
const PEER_TIMEOUT_MS = 15_000;
/** De quanto em quanto tempo confere conexões faltando. */
const ENSURE_EVERY_MS = 3_000;

export class VoiceManager {
  private myId: string | null = null;
  private members: RoomMemberView[] = [];
  private mic: MicState = 'on';
  private micOpts: MicOptions = { deviceId: null, noiseReduction: false };
  private sensitivity = -50;
  private micStream: MediaStream | null = null;
  /** Cópia da trilha do microfone que vai para os amigos (liga/desliga com a fala). */
  private sendTrack: MediaStreamTrack | null = null;
  private micMeter: Meter | null = null;
  private micError: string | null = null;
  private acquiring: Promise<void> | null = null;
  private testing = false;
  private loud = false;
  private lastLoud = 0;
  private micDb = -100;
  /** Última vez que chegou algum som (mesmo chiado) do microfone. */
  private lastSignal = 0;
  private micSilent = false;
  private readonly peers = new Map<string, Peer>();
  private ticker: ReturnType<typeof setInterval> | null = null;
  private lastEnsure = 0;

  constructor(private readonly deps: VoiceDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  view(): VoiceView {
    return {
      inRoom: this.myId !== null,
      mic: this.mic,
      micError: this.micError,
      speaking: this.isSending(),
      micDb: this.micDb,
      micSilent: this.micSilent && this.mic === 'on' && this.myId !== null,
      peers: [...this.peers.values()].map((p) => ({
        id: p.id,
        stream: p.stream,
        speaking: p.speaking,
        connected: p.pc.connectionState === 'connected',
      })),
    };
  }

  // ── Ajustes ─────────────────────────────────────────────────────────────────

  setMicState(mic: MicState): void {
    this.mic = mic;
    this.applyGate();
    this.deps.onChange();
  }

  setSensitivity(db: number): void {
    this.sensitivity = db;
  }

  /** Troca de microfone ou do tratamento: liga o microfone de novo com o ajuste novo. */
  async setMicOptions(opts: MicOptions): Promise<void> {
    const changed =
      opts.deviceId !== this.micOpts.deviceId ||
      opts.noiseReduction !== this.micOpts.noiseReduction;
    this.micOpts = opts;
    if (changed && this.micStream) {
      this.releaseMic();
      await this.ensureMic();
    }
  }

  /** Medidor das Configurações fora de uma sala. */
  async setTesting(on: boolean): Promise<void> {
    this.testing = on;
    if (on) await this.ensureMic();
    else if (!this.myId) this.releaseMic();
    this.deps.onChange();
  }

  // ── Sala ────────────────────────────────────────────────────────────────────

  updateRoom(members: RoomMemberView[] | null): void {
    if (!members) {
      if (this.myId) this.deps.log?.('voz: saí da sala');
      this.myId = null;
      this.members = [];
      for (const id of [...this.peers.keys()]) this.closePeer(id, true);
      if (!this.testing) this.releaseMic();
      this.deps.onChange();
      return;
    }
    const me = members.find((m) => m.isMe);
    this.myId = me?.id ?? null;
    this.members = members;
    if (this.myId) void this.ensureMic();
    this.ensurePeers();
    this.deps.onChange();
  }

  async onSignal(from: string, data: SignalData): Promise<void> {
    try {
      switch (data.kind) {
        case 'voice-offer': {
          if (!this.myId || !this.isPresent(from)) return;
          const old = this.peers.get(from);
          if (old) this.closePeer(from, false);
          await this.ensureMic();
          const p = this.newPeer(from, data.session);
          await p.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
          const tr = p.pc.getTransceivers()[0];
          if (tr) {
            tr.direction = 'sendrecv';
            await tr.sender.replaceTrack(this.sendTrack);
          }
          await this.flushIce(p);
          const answer = await p.pc.createAnswer();
          await p.pc.setLocalDescription(answer);
          await this.deps.send(from, {
            kind: 'voice-answer',
            session: p.session,
            sdp: answer.sdp ?? '',
          });
          break;
        }
        case 'voice-answer': {
          const p = this.peers.get(from);
          if (!p || p.session !== data.session) return;
          await p.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
          await this.flushIce(p);
          break;
        }
        case 'voice-ice': {
          const p = this.peers.get(from);
          if (!p || p.session !== data.session) return;
          if (p.pc.remoteDescription) await p.pc.addIceCandidate(data.candidate);
          else p.pendingIce.push(data.candidate);
          break;
        }
        case 'voice-bye': {
          const p = this.peers.get(from);
          if (p && p.session === data.session) this.closePeer(from, false);
          break;
        }
        default:
          return;
      }
    } catch (err) {
      this.deps.log?.('erro na voz', String(err));
      this.closePeer(from, false);
    }
    this.deps.onChange();
  }

  /** Conferência a cada 50 ms: detecção de voz, anéis e conexões. Pública para os testes. */
  tick(now = this.now()): void {
    let changed = false;
    if (this.micMeter) {
      this.micDb = this.micMeter.db();
      if (this.micDb > this.sensitivity) this.lastLoud = now;
      if (this.lastSignal === 0 || this.micDb > DEAD_SILENCE_DB) this.lastSignal = now;
      const silent = now - this.lastSignal > DEAD_SILENCE_MS;
      if (silent !== this.micSilent) {
        this.micSilent = silent;
        changed = true;
      }
      const loud = now - this.lastLoud < HANGOVER_MS && this.lastLoud > 0;
      if (loud !== this.loud) {
        this.loud = loud;
        this.applyGate();
        changed = true;
      }
    }
    for (const p of this.peers.values()) {
      if (p.meter) {
        if (p.meter.db() > REMOTE_SPEAKING_DB) p.lastLoud = now;
        const speaking = p.lastLoud > 0 && now - p.lastLoud < HANGOVER_MS;
        if (speaking !== p.speaking) {
          p.speaking = speaking;
          changed = true;
        }
      }
    }
    if (now - this.lastEnsure > ENSURE_EVERY_MS) {
      this.lastEnsure = now;
      this.ensurePeers(now);
    }
    if (changed || this.testing) this.deps.onChange();
  }

  /** Tudo desligado (programa fechando). */
  shutdown(): void {
    this.updateRoom(null);
    this.testing = false;
    this.releaseMic();
  }

  // ── Interno ─────────────────────────────────────────────────────────────────

  private isSending(): boolean {
    return this.mic === 'on' && this.loud && this.sendTrack !== null;
  }

  private applyGate(): void {
    if (this.sendTrack) this.sendTrack.enabled = this.isSending();
  }

  private isPresent(id: string): boolean {
    return this.members.some((m) => m.id === id && m.connected && !m.isMe);
  }

  private ensurePeers(now = this.now()): void {
    if (!this.myId) return;
    for (const p of [...this.peers.values()]) {
      const state = p.pc.connectionState;
      const stale = state !== 'connected' && now - p.createdAt > PEER_TIMEOUT_MS;
      if (!this.isPresent(p.id) || state === 'failed' || state === 'closed' || stale) {
        this.closePeer(p.id, this.isPresent(p.id));
      }
    }
    for (const m of this.members) {
      if (m.isMe || !m.connected || this.peers.has(m.id)) continue;
      // Quem tem o id menor oferece; o outro espera a oferta.
      if (this.myId < m.id) void this.offerTo(m.id);
    }
    this.ensureTicker();
  }

  private async offerTo(id: string): Promise<void> {
    let p: Peer;
    try {
      p = this.newPeer(id, this.deps.newId());
    } catch (err) {
      this.deps.log?.('voz: não foi possível criar a conexão', String(err));
      return;
    }
    try {
      const tr = p.pc.addTransceiver('audio', { direction: 'sendrecv' });
      await this.ensureMic();
      if (this.peers.get(id) !== p) return;
      await tr.sender.replaceTrack(this.sendTrack);
      const offer = await p.pc.createOffer();
      await p.pc.setLocalDescription(offer);
      this.deps.log?.('voz: conectando com alguém da sala');
      await this.deps.send(id, { kind: 'voice-offer', session: p.session, sdp: offer.sdp ?? '' });
    } catch (err) {
      this.deps.log?.('voz: falha ao oferecer', String(err));
      this.closePeer(id, false);
    }
  }

  private newPeer(id: string, session: string): Peer {
    const pc = this.deps.createPeerConnection();
    const p: Peer = {
      id,
      session,
      pc,
      pendingIce: [],
      stream: null,
      meter: null,
      speaking: false,
      lastLoud: 0,
      createdAt: this.now(),
    };
    this.peers.set(id, p);
    pc.ontrack = (ev) => {
      if (this.peers.get(id) !== p) return;
      p.stream = ev.streams[0] ?? new MediaStream([ev.track]);
      p.meter?.stop();
      try {
        p.meter = this.deps.meter(p.stream);
      } catch {
        p.meter = null;
      }
      this.deps.onChange();
    };
    pc.onicecandidate = (ev) => {
      const c = ev.candidate;
      if (!c) return;
      void this.deps.send(id, {
        kind: 'voice-ice',
        session,
        candidate: {
          candidate: c.candidate,
          sdpMid: c.sdpMid ?? null,
          sdpMLineIndex: c.sdpMLineIndex ?? null,
        },
      });
    };
    pc.onconnectionstatechange = () => {
      if (this.peers.get(id) !== p) return;
      this.deps.log?.(`voz: conexão ${pc.connectionState}`);
      this.deps.onChange();
    };
    return p;
  }

  private closePeer(id: string, notify: boolean): void {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    if (notify) void this.deps.send(id, { kind: 'voice-bye', session: p.session });
    p.meter?.stop();
    p.pc.close();
  }

  private async flushIce(p: Peer): Promise<void> {
    for (const c of p.pendingIce.splice(0)) await p.pc.addIceCandidate(c);
  }

  private ensureTicker(): void {
    const needed = this.myId !== null || this.testing;
    if (needed && !this.ticker && typeof setInterval !== 'undefined') {
      this.ticker = setInterval(() => this.tick(), 50);
    } else if (!needed && this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
  }

  private ensureMic(): Promise<void> {
    if (this.micStream) return Promise.resolve();
    if (!this.acquiring) {
      this.acquiring = (async () => {
        try {
          const stream = await this.deps.getMic(this.micOpts);
          const track = stream.getAudioTracks()[0];
          if (!track) throw Object.assign(new Error('sem áudio'), { name: 'NotFoundError' });
          if (!this.myId && !this.testing) {
            // Saiu da sala enquanto o Windows liberava o microfone.
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          this.micStream = stream;
          this.sendTrack = track.clone();
          this.micError = null;
          try {
            this.micMeter = this.deps.meter(stream);
          } catch {
            this.micMeter = null;
          }
          track.addEventListener('ended', () => {
            if (this.micStream !== stream) return;
            this.deps.log?.('voz: o microfone foi desconectado');
            this.releaseMic();
            this.micError = MIC_ERRORS.missing;
            this.deps.onChange();
          });
          this.applyGate();
          for (const p of this.peers.values()) {
            const tr = p.pc.getTransceivers()[0];
            if (tr) await tr.sender.replaceTrack(this.sendTrack);
          }
          this.deps.log?.('voz: microfone ligado');
        } catch (err) {
          const name = (err as { name?: string }).name ?? '';
          this.micError =
            name === 'NotAllowedError' || name === 'SecurityError'
              ? MIC_ERRORS.denied
              : name === 'NotFoundError' || name === 'OverconstrainedError'
                ? MIC_ERRORS.missing
                : MIC_ERRORS.other;
          this.deps.log?.('voz: microfone indisponível', name || String(err));
        } finally {
          this.acquiring = null;
          this.ensureTicker();
          this.deps.onChange();
        }
      })();
    }
    return this.acquiring;
  }

  private releaseMic(): void {
    this.micMeter?.stop();
    this.micMeter = null;
    this.sendTrack?.stop();
    this.sendTrack = null;
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.loud = false;
    this.micDb = -100;
    this.lastSignal = 0;
    this.micSilent = false;
    for (const p of this.peers.values()) {
      const tr = p.pc.getTransceivers()[0];
      if (tr) void tr.sender.replaceTrack(null).catch(() => {});
    }
    this.ensureTicker();
  }
}
