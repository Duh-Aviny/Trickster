import { describe, expect, it, vi } from 'vitest';
import type { RoomMemberView, SignalData } from '@tf/protocol';
import { FAIL_REASONS, RtcManager, withStereoOpus } from './rtc';

/** Conexão WebRTC de mentira, só para conferir a ordem das mensagens. */
class FakePc {
  remoteDescription: unknown = null;
  connectionState = 'new';
  closed = false;
  senders: {
    track: unknown;
    getParameters: () => { encodings: object[] };
    setParameters: ReturnType<typeof vi.fn>;
  }[] = [];
  onicecandidate: ((e: { candidate: unknown }) => void) | null = null;
  ontrack: ((e: { streams: unknown[]; track: unknown }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  added: unknown[] = [];
  codecPrefs: string[] = [];
  frames = 0;
  async getStats() {
    return new Map<string, Record<string, unknown>>([
      [
        'in',
        {
          id: 'in',
          type: 'inbound-rtp',
          kind: 'video',
          framesDecoded: this.frames,
          framesReceived: this.frames,
          frameWidth: 1280,
          frameHeight: 720,
          bytesReceived: this.frames * 1000,
          codecId: 'c',
        },
      ],
      ['c', { id: 'c', type: 'codec', mimeType: 'video/H264' }],
    ]);
  }
  addTransceiver(track: unknown) {
    this.senders.push({
      track,
      getParameters: () => ({ encodings: [{}] }),
      setParameters: vi.fn().mockResolvedValue(undefined),
    });
    return { setCodecPreferences: vi.fn() };
  }
  getSenders() {
    return this.senders;
  }
  async createOffer() {
    return { type: 'offer', sdp: 'OFFER' };
  }
  async createAnswer() {
    return { type: 'answer', sdp: 'ANSWER' };
  }
  async setLocalDescription() {}
  async setRemoteDescription(d: unknown) {
    this.remoteDescription = d;
  }
  async addIceCandidate(c: unknown) {
    this.added.push(c);
  }
  close() {
    this.closed = true;
  }
}

const track = () => {
  const listeners: Record<string, () => void> = {};
  return {
    contentHint: '',
    readyState: 'live',
    stop: vi.fn(),
    addEventListener: (ev: string, fn: () => void) => {
      listeners[ev] = fn;
    },
    fire: (ev: string) => listeners[ev]?.(),
  };
};

function setup() {
  const sent: { to: string; data: SignalData }[] = [];
  const pcs: FakePc[] = [];
  const t = { ...track(), getSettings: () => ({ width: 1920, height: 1080 }) };
  const stream = { getVideoTracks: () => [t], getTracks: () => [t] } as unknown as MediaStream;
  let n = 0;
  const shareStates: unknown[] = [];
  const m = new RtcManager({
    send: async (to, data) => {
      sent.push({ to, data });
      return true;
    },
    setShareState: async (sharing, label) => {
      shareStates.push({ sharing, label });
      return true;
    },
    getDisplayMedia: async () => stream,
    createPeerConnection: () => {
      const pc = new FakePc();
      pcs.push(pc);
      return pc as unknown as RTCPeerConnection;
    },
    newId: () => `abcdef00000000${(n++).toString().padStart(2, '0')}`,
    onChange: () => {},
  });
  return { m, sent, pcs, t, shareStates };
}

const member = (id: string, extra: Partial<RoomMemberView> = {}): RoomMemberView => ({
  id,
  name: id,
  card: { rank: 'A', suit: 's' },
  isOwner: false,
  isMe: false,
  connected: true,
  sharing: false,
  mic: 'on',
  avatar: null,
  ...extra,
});

describe('motor do vídeo', () => {
  it('transmissor: pedido de assistir → oferta; resposta → conectado; até 1080p60 por padrão', async () => {
    const { m, sent, pcs, shareStates } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')], null);
    await m.startShare('Tela 1');

    expect(shareStates).toEqual([{ sharing: true, label: 'Tela 1' }]);

    await m.onSignal('bbbbbbbb', { kind: 'watch', session: 'abcdef0123456789' });
    expect(sent.at(-1)).toEqual({
      to: 'bbbbbbbb',
      data: { kind: 'offer', session: 'abcdef0123456789', sdp: 'OFFER' },
    });
    expect(m.view().viewers).toEqual(['bbbbbbbb']);

    await m.onSignal('bbbbbbbb', { kind: 'answer', session: 'abcdef0123456789', sdp: 'ANSWER' });
    // Sem pedido explícito: até 1080p a 60 quadros.
    expect(pcs[0]!.senders[0]!.setParameters).toHaveBeenCalledWith(
      expect.objectContaining({
        // 0.4.15: com a rede apertada, segura a nitidez (baixa os quadros primeiro).
        degradationPreference: 'maintain-resolution',
        encodings: [expect.objectContaining({ maxFramerate: 60, scaleResolutionDownBy: 1 })],
      }),
    );
  });

  it('espectador: assistir → oferta → resposta; caminhos de rede esperam a descrição', async () => {
    const { m, sent, pcs } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb', { sharing: true })], null);
    m.watch('bbbbbbbb');
    const session = (sent[0]!.data as { session: string }).session;
    expect(sent[0]).toEqual({
      to: 'bbbbbbbb',
      data: { kind: 'watch', session, prefs: { maxHeight: 1080, fps: 60 } },
    });
    await m.onSignal('bbbbbbbb', { kind: 'offer', session, sdp: 'OFFER' });
    expect(sent.at(-1)?.data).toMatchObject({ kind: 'answer', sdp: 'ANSWER' });
    await m.onSignal('bbbbbbbb', {
      kind: 'ice',
      session,
      candidate: { candidate: 'c1', sdpMid: '0', sdpMLineIndex: 0 },
    });
    expect(pcs[0]!.added).toHaveLength(1);
    // Oferta de outra sessão ou de outra pessoa é ignorada.
    await m.onSignal('cccccccc', { kind: 'offer', session, sdp: 'X' });
    expect(pcs).toHaveLength(1);
  });

  it('quem não está transmitindo responde "bye" a pedidos', async () => {
    const { m, sent } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')], null);
    await m.onSignal('bbbbbbbb', { kind: 'watch', session: 'abcdef0123456789' });
    expect(sent).toEqual([{ to: 'bbbbbbbb', data: { kind: 'bye', session: 'abcdef0123456789' } }]);
  });

  it('parar de transmitir avisa quem assiste e fecha as conexões', async () => {
    const { m, sent, pcs, shareStates } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')], null);
    await m.startShare('Tela 1');
    await m.onSignal('bbbbbbbb', { kind: 'watch', session: 'abcdef0123456789' });
    await m.stopShare();
    expect(sent.at(-1)).toEqual({
      to: 'bbbbbbbb',
      data: { kind: 'bye', session: 'abcdef0123456789' },
    });
    expect(pcs[0]!.closed).toBe(true);
    expect(shareStates.at(-1)).toEqual({ sharing: false, label: undefined });
  });

  it('janela compartilhada fechada (fim da captura) para a transmissão sozinha', async () => {
    const { m, t } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true })], null);
    await m.startShare('Chrome');
    t.fire('ended');
    await vi.waitFor(() => expect(m.view().share).toBeNull());
  });

  it('espectador que sai da sala some da lista de quem assiste', async () => {
    const { m, pcs } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')], null);
    await m.startShare('Tela 1');
    await m.onSignal('bbbbbbbb', { kind: 'watch', session: 'abcdef0123456789' });
    m.updateRoom([member('aaaaaaaa', { isMe: true })], null);
    expect(m.view().viewers).toEqual([]);
    expect(pcs[0]!.closed).toBe(true);
  });

  it('sair da sala para tudo', async () => {
    const { m } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb', { sharing: true })], null);
    await m.startShare('Tela 1');
    m.watch('bbbbbbbb');
    m.updateRoom(null, null);
    await vi.waitFor(() => expect(m.view()).toEqual({ share: null, viewers: [], watching: [] }));
  });

  it('envia todos os caminhos de rede (não só o do Radmin) — correção da tela preta', async () => {
    const { m, sent, pcs } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')], '26.1.2.3');
    await m.startShare('Tela 1');
    await m.onSignal('bbbbbbbb', { kind: 'watch', session: 'abcdef0123456789' });
    pcs[0]!.onicecandidate?.({
      candidate: {
        candidate: 'candidate:1 1 udp 1 192.168.0.5 5000 typ host',
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    });
    expect(sent.at(-1)?.data).toMatchObject({ kind: 'ice' });
  });

  async function connectedWatch(frames: number) {
    const ctx = setup();
    ctx.m.updateRoom(
      [member('aaaaaaaa', { isMe: true }), member('bbbbbbbb', { sharing: true })],
      null,
    );
    ctx.m.watch('bbbbbbbb');
    const session = (ctx.sent[0]!.data as { session: string }).session;
    await ctx.m.onSignal('bbbbbbbb', { kind: 'offer', session, sdp: 'OFFER' });
    const pc = ctx.pcs[0]!;
    pc.connectionState = 'connected';
    pc.frames = frames;
    return { ...ctx, pc, session };
  }

  it('só fica "ao vivo" quando a imagem chega de verdade (quadros mostrados)', async () => {
    const { m, pc } = await connectedWatch(0);
    const t0 = Date.now();
    await m.tick(t0);
    expect(m.view().watching[0]?.status).toBe('connecting');
    pc.frames = 30;
    await m.tick(t0 + 1000);
    expect(m.view().watching[0]?.status).toBe('live');
    expect(m.view().watching[0]?.stats).toMatchObject({ width: 1280, height: 720, codec: 'H264' });
  });

  it('conectou mas a imagem não chega: troca sozinho para o plano B (VP8)', async () => {
    const { m, sent } = await connectedWatch(0);
    const t0 = Date.now();
    await m.tick(t0);
    await m.tick(t0 + 6_000);
    const last = sent.at(-1)!;
    expect(last.data).toMatchObject({ kind: 'watch', codec: 'vp8' });
    expect(m.view().watching[0]?.codec).toBe('vp8');
  });

  it('quem transmite respeita o pedido de VP8', async () => {
    const { m, pcs } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')], null);
    await m.startShare('Tela 1');
    await m.onSignal('bbbbbbbb', { kind: 'watch', session: 'abcdef0123456789', codec: 'vp8' });
    expect(pcs).toHaveLength(1);
  });

  it('sem resposta de quem transmite: mostra o motivo e permite tentar de novo', async () => {
    const { m } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb', { sharing: true })], null);
    m.watch('bbbbbbbb');
    await m.tick(Date.now() + 9_000);
    expect(m.view().watching[0]).toMatchObject({ status: 'failed', reason: FAIL_REASONS.noAnswer });
    m.unwatch();
  });
});

describe('várias telas ao mesmo tempo (0.4.13)', () => {
  const sharers = ['bbbbbbbb', 'cccccccc', 'dddddddd', 'eeeeeeee', 'ffffffff'];
  const room = () => [
    member('aaaaaaaa', { isMe: true }),
    ...sharers.map((id) => member(id, { sharing: true })),
  ];

  it('assiste até 4; a quinta é recusada; cada uma com a sua sessão', () => {
    const { m, sent } = setup();
    m.updateRoom(room(), null);
    expect(sharers.slice(0, 4).map((id) => m.watch(id))).toEqual([true, true, true, true]);
    expect(m.watch('ffffffff')).toBe(false);
    expect(m.view().watching.map((w) => w.sharerId)).toEqual(sharers.slice(0, 4));
    const sessions = new Set(
      sent
        .filter((x) => x.data.kind === 'watch')
        .map((x) => (x.data as { session: string }).session),
    );
    expect(sessions.size).toBe(4);
    // Pedir de novo a mesma tela não abre outra.
    expect(m.watch('bbbbbbbb')).toBe(true);
    expect(m.view().watching).toHaveLength(4);
  });

  it('qualidade por tela: muda só a daquela pessoa; parar uma não mexe nas outras', () => {
    const { m, sent } = setup();
    m.updateRoom(room(), null);
    m.watch('bbbbbbbb', 'auto', { maxHeight: 720, fps: 60 });
    m.watch('cccccccc', 'auto', { maxHeight: 720, fps: 60 });
    m.setWatchPrefs('cccccccc', { maxHeight: 144, fps: 30 });
    const last = sent.at(-1)!;
    expect(last.to).toBe('cccccccc');
    expect(last.data).toMatchObject({ kind: 'prefs', prefs: { maxHeight: 144, fps: 30 } });
    const before = sent.length;
    m.setWatchPrefs('cccccccc', { maxHeight: 144, fps: 30 });
    expect(sent.length).toBe(before); // igual: não manda de novo
    m.unwatch('bbbbbbbb');
    expect(sent.at(-1)).toMatchObject({ to: 'bbbbbbbb', data: { kind: 'bye' } });
    expect(m.view().watching.map((w) => w.sharerId)).toEqual(['cccccccc']);
    expect(m.view().watching[0]!.prefs).toEqual({ maxHeight: 144, fps: 30 });
  });

  it('oferta e caminhos de rede vão para a tela certa', async () => {
    const { m, sent, pcs } = setup();
    m.updateRoom(room(), null);
    m.watch('bbbbbbbb');
    m.watch('cccccccc');
    const sess = (id: string) =>
      (sent.find((x) => x.to === id && x.data.kind === 'watch')!.data as { session: string })
        .session;
    await m.onSignal('cccccccc', { kind: 'offer', session: sess('cccccccc'), sdp: 'O' });
    await m.onSignal('bbbbbbbb', { kind: 'offer', session: sess('bbbbbbbb'), sdp: 'O' });
    expect(pcs).toHaveLength(2);
    // Sessão de uma pessoa vinda de outra: ignorada.
    await m.onSignal('bbbbbbbb', { kind: 'offer', session: sess('cccccccc'), sdp: 'X' });
    expect(pcs).toHaveLength(2);
    // Quem parou de transmitir sai da lista; a outra continua.
    m.updateRoom(
      [
        member('aaaaaaaa', { isMe: true }),
        member('bbbbbbbb', { sharing: true }),
        member('cccccccc'),
      ],
      null,
    );
    expect(m.view().watching.map((w) => w.sharerId)).toEqual(['bbbbbbbb']);
    expect(pcs[0]!.closed).toBe(true);
  });

  it('trocar de tela não derruba quem assiste (troca a imagem em cada conexão)', async () => {
    const { m, pcs, t: oldTrack } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')], null);
    await m.startShare('Tela 1');
    await m.onSignal('bbbbbbbb', { kind: 'watch', session: 'abcdef0123456789' });
    const sender = pcs[0]!.senders[0]! as { track: unknown; replaceTrack?: unknown };
    const replaced: unknown[] = [];
    sender.track = { kind: 'video' };
    sender.replaceTrack = async (tr: unknown) => replaced.push(tr);
    await m.switchShare('Janela do jogo');
    expect(replaced).toHaveLength(1);
    expect(m.view().share?.label).toBe('Janela do jogo');
    expect(m.view().viewers).toEqual(['bbbbbbbb']);
    expect(oldTrack.stop).toHaveBeenCalled();
    expect(pcs[0]!.closed).toBe(false);
  });
});

describe('diagnóstico de caminhos', async () => {
  const { describeCandidate } = await import('./rtc');
  it('lê endereço e tipo de um caminho de rede', () => {
    expect(
      describeCandidate('candidate:1 1 udp 2122260223 26.0.0.11 50000 typ host generation 0'),
    ).toBe('26.0.0.11 (host)');
    expect(describeCandidate('lixo')).toBeNull();
  });
});

describe('qualidade por espectador', async () => {
  const { bitrateFor, scaleFor } = await import('./rtc');
  it('contas de redução e velocidade', () => {
    expect(scaleFor(1080, 720)).toBe(1.5);
    expect(scaleFor(768, 1080)).toBe(1); // nunca aumenta além da tela de quem transmite
    expect(bitrateFor(1920, 1080, 60)).toBe(14_929_920);
    expect(bitrateFor(320, 180, 30)).toBe(2_500_000);
    expect(bitrateFor(3840, 2160, 60)).toBe(20_000_000);
  });

  it('cada espectador recebe o que pediu; limite de quem transmite vale para todos', async () => {
    const { m, pcs } = setup();
    m.updateRoom(
      [member('aaaaaaaa', { isMe: true }), member('bbbbbbbb'), member('cccccccc')],
      null,
    );
    await m.startShare('Tela 1');
    await m.onSignal('bbbbbbbb', {
      kind: 'watch',
      session: 'abcdef0123456789',
      prefs: { maxHeight: 1080, fps: 60 },
    });
    await m.onSignal('cccccccc', {
      kind: 'watch',
      session: 'abcdef0123456780',
      prefs: { maxHeight: 480, fps: 30 },
    });
    await m.onSignal('bbbbbbbb', { kind: 'answer', session: 'abcdef0123456789', sdp: 'A' });
    await m.onSignal('cccccccc', { kind: 'answer', session: 'abcdef0123456780', sdp: 'A' });
    const last = (i: number) =>
      pcs[i]!.senders[0]!.setParameters.mock.calls.at(-1)![0].encodings[0];
    expect(last(0)).toMatchObject({ scaleResolutionDownBy: 1, maxFramerate: 60 });
    expect(last(1)).toMatchObject({ scaleResolutionDownBy: 2.25, maxFramerate: 30 });

    // Quem assiste muda para 720p durante a transmissão.
    await m.onSignal('bbbbbbbb', {
      kind: 'prefs',
      session: 'abcdef0123456789',
      prefs: { maxHeight: 720, fps: 60 },
    });
    expect(last(0)).toMatchObject({ scaleResolutionDownBy: 1.5 });

    // Quem transmite limita a 480p: vale para todos.
    m.setShareCap(480);
    await vi.waitFor(() => expect(last(0)).toMatchObject({ scaleResolutionDownBy: 2.25 }));
  });

  it('quem assiste avisa a mudança de qualidade na hora', () => {
    const { m, sent } = setup();
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb', { sharing: true })], null);
    m.watch('bbbbbbbb');
    expect(sent[0]!.data).toMatchObject({ kind: 'watch', prefs: { maxHeight: 1080, fps: 60 } });
    m.setViewPrefs({ maxHeight: 480, fps: 30 });
    expect(sent.at(-1)!.data).toMatchObject({ kind: 'prefs', prefs: { maxHeight: 480, fps: 30 } });
    m.unwatch();
  });
});

describe('som do computador junto com a tela (Etapa 5)', () => {
  it('estéreo e 128 kb/s só onde ainda não tem', () => {
    const sdp =
      'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1\r\n';
    const out = withStereoOpus(sdp);
    expect(out).toContain(
      'a=fmtp:111 minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=128000\r\n',
    );
    expect(withStereoOpus(out)).toBe(out);
    expect(withStereoOpus('v=0\r\nm=video 9\r\n')).toBe('v=0\r\nm=video 9\r\n');
  });

  it('a trilha do som do computador vai na mesma conexão da imagem', async () => {
    const ctx = setup();
    const audio = { kind: 'audio', id: 'som' } as unknown as MediaStreamTrack;
    const m = new RtcManager({
      send: async (to, data) => {
        ctx.sent.push({ to, data });
        return true;
      },
      setShareState: async () => true,
      getDisplayMedia: async () =>
        ({ getVideoTracks: () => [ctx.t], getTracks: () => [ctx.t] }) as unknown as MediaStream,
      createPeerConnection: () => {
        const pc = new FakePc();
        ctx.pcs.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      getSystemAudioTrack: async () => audio,
      newId: () => 'abcdef0000000000',
      onChange: () => {},
    });
    m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')], null);
    await m.startShare('Tela 1');
    await m.onSignal('bbbbbbbb', { kind: 'watch', session: 'abcdef0123456789' });
    const pc = ctx.pcs.at(-1);
    expect(pc?.senders.map((x) => x.track)).toEqual([ctx.t, audio]);
  });

  it('sem som do computador (ou falhou): a tela vai sozinha', async () => {
    const ctx = setup();
    ctx.m.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')], null);
    await ctx.m.startShare('Tela 1');
    await ctx.m.onSignal('bbbbbbbb', { kind: 'watch', session: 'abcdef0123456789' });
    expect(ctx.pcs.at(-1)?.senders).toHaveLength(1);
  });
});
