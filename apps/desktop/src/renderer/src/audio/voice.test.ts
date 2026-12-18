import { describe, expect, it, vi } from 'vitest';
import type { NetSnapshot, RoomMemberView, SignalData } from '@tf/protocol';
import { MIC_ERRORS, VoiceManager, type MicOptions } from './voice';
import { soundsForSnapshot } from './ui-sounds';

/** Conexão de voz de mentira. */
class FakePc {
  connectionState = 'new';
  remoteDescription: unknown = null;
  closed = false;
  transceivers: {
    direction: string;
    sender: { track: unknown; replaceTrack: (t: unknown) => Promise<void> };
  }[] = [];
  added: unknown[] = [];
  ontrack: ((e: { streams: unknown[]; track: unknown }) => void) | null = null;
  onicecandidate: ((e: { candidate: unknown }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  addTransceiver(_kind: string, init: { direction: string }) {
    const tr = {
      direction: init.direction,
      sender: {
        track: null as unknown,
        replaceTrack: async (t: unknown) => {
          tr.sender.track = t;
        },
      },
    };
    this.transceivers.push(tr);
    return tr;
  }
  getTransceivers() {
    return this.transceivers;
  }
  async createOffer() {
    return { type: 'offer', sdp: 'VOFFER' };
  }
  async createAnswer() {
    return { type: 'answer', sdp: 'VANSWER' };
  }
  async setLocalDescription() {}
  async setRemoteDescription(d: { type: string }) {
    this.remoteDescription = d;
    if (d.type === 'offer' && this.transceivers.length === 0) {
      this.addTransceiver('audio', { direction: 'recvonly' });
    }
  }
  async addIceCandidate(c: unknown) {
    this.added.push(c);
  }
  close() {
    this.closed = true;
  }
}

function fakeTrack() {
  const t = {
    enabled: true,
    stopped: false,
    stop: vi.fn(() => {
      t.stopped = true;
    }),
    clone: () => fakeTrack(),
    addEventListener: vi.fn(),
  };
  return t;
}

function setup(opts: { micFails?: string } = {}) {
  const sent: { to: string; data: SignalData }[] = [];
  const pcs: FakePc[] = [];
  const micCalls: MicOptions[] = [];
  const micTracks: ReturnType<typeof fakeTrack>[] = [];
  const level = { db: -100 };
  let now = 1_000;
  let n = 0;
  const v = new VoiceManager({
    send: async (to, data) => {
      sent.push({ to, data });
      return true;
    },
    createPeerConnection: () => {
      const pc = new FakePc();
      pcs.push(pc);
      return pc as unknown as RTCPeerConnection;
    },
    newId: () => `abcdef00000000${(n++).toString().padStart(2, '0')}`,
    getMic: async (o) => {
      micCalls.push(o);
      if (opts.micFails) throw Object.assign(new Error('x'), { name: opts.micFails });
      const t = fakeTrack();
      micTracks.push(t);
      return { getAudioTracks: () => [t], getTracks: () => [t] } as unknown as MediaStream;
    },
    meter: () => ({ db: () => level.db, stop: vi.fn() }),
    onChange: () => {},
    now: () => now,
  });
  return {
    v,
    sent,
    pcs,
    micCalls,
    micTracks,
    level,
    advance: (ms: number) => {
      now += ms;
      v.tick(now);
    },
  };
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

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('voz entre as pessoas da sala', () => {
  it('quem tem o id menor oferece; o outro só espera', async () => {
    const a = setup();
    a.v.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')]);
    await flush();
    expect(a.sent.at(-1)?.data).toMatchObject({ kind: 'voice-offer', sdp: 'VOFFER' });
    expect(a.pcs).toHaveLength(1);

    const b = setup();
    b.v.updateRoom([member('aaaaaaaa'), member('bbbbbbbb', { isMe: true })]);
    await flush();
    expect(b.sent).toHaveLength(0);
    expect(b.pcs).toHaveLength(0);
    a.v.shutdown();
    b.v.shutdown();
  });

  it('oferta → resposta com o microfone; caminhos antes da resposta esperam na fila', async () => {
    const b = setup();
    b.v.updateRoom([member('aaaaaaaa'), member('bbbbbbbb', { isMe: true })]);
    await flush();
    const session = 'abcdef0123456789';
    await b.v.onSignal('aaaaaaaa', { kind: 'voice-offer', session, sdp: 'VOFFER' });
    const pc = b.pcs[0];
    expect(pc?.transceivers[0]?.direction).toBe('sendrecv');
    expect(pc?.transceivers[0]?.sender.track).toBeTruthy();
    expect(b.sent.at(-1)?.data).toEqual({ kind: 'voice-answer', session, sdp: 'VANSWER' });
    const cand = { candidate: 'c', sdpMid: '0', sdpMLineIndex: 0 };
    await b.v.onSignal('aaaaaaaa', { kind: 'voice-ice', session, candidate: cand });
    expect(pc?.added).toEqual([cand]);
    // Mensagem de outra sessão é ignorada.
    await b.v.onSignal('aaaaaaaa', {
      kind: 'voice-ice',
      session: 'abcdef9999999999',
      candidate: cand,
    });
    expect(pc?.added).toHaveLength(1);
    b.v.shutdown();
  });

  it('anti-eco sempre; tratamento só se pedir; microfone só dentro da sala', async () => {
    const t = setup();
    t.v.updateRoom([member('aaaaaaaa', { isMe: true })]);
    await flush();
    expect(t.micCalls).toEqual([{ deviceId: null, noiseReduction: false }]);
    await t.v.setMicOptions({ deviceId: 'mic2', noiseReduction: true });
    expect(t.micCalls.at(-1)).toEqual({ deviceId: 'mic2', noiseReduction: true });
    expect(t.micTracks[0]?.stopped).toBe(true);
    t.v.updateRoom(null);
    expect(t.micTracks.at(-1)?.stopped).toBe(true);
    expect(t.v.view().inRoom).toBe(false);
  });

  it('detecção de voz: só manda som acima da sensibilidade, com cauda de 400 ms', async () => {
    const t = setup();
    t.v.setSensitivity(-50);
    t.v.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')]);
    await flush();
    await flush();
    const send = t.pcs[0]?.transceivers[0]?.sender.track as { enabled: boolean };
    t.advance(50);
    expect(send.enabled).toBe(false);
    t.level.db = -30;
    t.advance(50);
    expect(send.enabled).toBe(true);
    expect(t.v.view().speaking).toBe(true);
    t.level.db = -80;
    t.advance(300);
    expect(send.enabled).toBe(true);
    t.advance(200);
    expect(send.enabled).toBe(false);
    t.v.shutdown();
  });

  it('mudo e ensurdecido nunca mandam som', async () => {
    const t = setup();
    t.v.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')]);
    await flush();
    await flush();
    const send = t.pcs[0]?.transceivers[0]?.sender.track as { enabled: boolean };
    t.level.db = -20;
    t.advance(50);
    expect(send.enabled).toBe(true);
    t.v.setMicState('muted');
    expect(send.enabled).toBe(false);
    t.v.setMicState('deaf');
    t.advance(50);
    expect(send.enabled).toBe(false);
    expect(t.v.view().speaking).toBe(false);
    t.v.setMicState('on');
    expect(send.enabled).toBe(true);
    t.v.shutdown();
  });

  it('amigo falando acende o anel; quem sai tem a conexão fechada', async () => {
    const t = setup();
    t.v.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')]);
    await flush();
    t.pcs[0]?.ontrack?.({ streams: [{ id: 's' }], track: {} });
    t.level.db = -30;
    t.advance(50);
    expect(t.v.view().peers[0]).toMatchObject({ id: 'bbbbbbbb', speaking: true });
    const before = t.sent.length;
    t.v.updateRoom([member('aaaaaaaa', { isMe: true })]);
    expect(t.pcs[0]?.closed).toBe(true);
    // Quem saiu não recebe "tchau" (já não está lá).
    expect(t.sent).toHaveLength(before);
    t.v.shutdown();
  });

  it('conexão que não fecha em 15 s começa de novo', async () => {
    const t = setup();
    t.v.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')]);
    await flush();
    expect(t.pcs).toHaveLength(1);
    t.advance(16_000);
    await flush();
    expect(t.pcs[0]?.closed).toBe(true);
    expect(t.pcs).toHaveLength(2);
    t.v.shutdown();
  });

  it('silêncio absoluto por 10 s com o microfone ligado → "microfone sem som" (D-130)', async () => {
    const t = setup();
    t.v.updateRoom([member('aaaaaaaa', { isMe: true })]);
    await flush();
    t.level.db = -100; // Voicemeeter desligado / fio solto
    t.advance(50);
    t.advance(9_000);
    expect(t.v.view().micSilent).toBe(false);
    t.advance(1_100);
    expect(t.v.view().micSilent).toBe(true);
    t.v.setMicState('muted');
    expect(t.v.view().micSilent).toBe(false); // no mudo não avisa
    t.v.setMicState('on');
    t.level.db = -75; // chiado de um microfone de verdade
    t.advance(50);
    expect(t.v.view().micSilent).toBe(false);
    t.advance(20_000);
    expect(t.v.view().micSilent).toBe(false); // quieto, mas com chiado: não avisa
    t.v.shutdown();
  });

  it('Windows bloqueou o microfone: explica e continua ouvindo os outros', async () => {
    const t = setup({ micFails: 'NotAllowedError' });
    t.v.updateRoom([member('aaaaaaaa', { isMe: true }), member('bbbbbbbb')]);
    await flush();
    await flush();
    expect(t.v.view().micError).toBe(MIC_ERRORS.denied);
    expect(t.sent.at(-1)?.data.kind).toBe('voice-offer');
    expect(t.pcs[0]?.transceivers[0]?.direction).toBe('sendrecv');
    t.v.shutdown();
  });
});

describe('sons do programa por mudança na sala', () => {
  const base: NetSnapshot = {
    network: { ip: null },
    discovered: [],
    people: [],
    mode: 'owner',
    knocking: null,
    room: {
      name: 'Sala',
      isOwner: true,
      host: 'h',
      port: 1,
      members: [member('aaaaaaaa', { isMe: true })],
    },
    knocks: [],
    notice: null,
  };
  it('porta, entrou, saiu e transmitir', () => {
    const withKnock = { ...base, knocks: [{ id: 'cccccccc', name: 'Bia' }] };
    expect(soundsForSnapshot(base, withKnock)).toEqual(['porta']);
    expect(soundsForSnapshot(withKnock, withKnock)).toEqual([]);
    const joined = {
      ...base,
      room: { ...base.room!, members: [...base.room!.members, member('bbbbbbbb')] },
    };
    expect(soundsForSnapshot(base, joined)).toEqual(['entrou']);
    expect(soundsForSnapshot(joined, base)).toEqual(['saiu']);
    const sharing = {
      ...joined,
      room: {
        ...joined.room,
        members: [joined.room.members[0]!, member('bbbbbbbb', { sharing: true })],
      },
    };
    expect(soundsForSnapshot(joined, sharing)).toEqual(['transmitir']);
    // Eu mesmo transmitindo não toca.
    const meSharing = {
      ...joined,
      room: {
        ...joined.room,
        members: [member('aaaaaaaa', { isMe: true, sharing: true }), member('bbbbbbbb')],
      },
    };
    expect(soundsForSnapshot(joined, meSharing)).toEqual([]);
    const out = { ...base, room: null, mode: 'idle' as const };
    expect(soundsForSnapshot(out, base)).toEqual(['entrou']);
    expect(soundsForSnapshot(base, out)).toEqual(['saiu']);
  });
});
