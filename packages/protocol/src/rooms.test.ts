import { describe, expect, it } from 'vitest';
import {
  KNOCK_TIMEOUT_MS,
  MAX_ANNOUNCE_BYTES,
  PROTOCOL_VERSION,
  encodeAnnounce,
  ipcContract,
  ipcEvents,
  netSnapshotSchema,
  nextCard,
  parseAnnounce,
  parseClientMessage,
  parseServerMessage,
  type Card,
} from './index.js';

describe('cartas', () => {
  it('dono recebe Ás e os próximos Rei, Dama, Valete e 10, sem repetir naipe', () => {
    const taken: Card[] = [];
    for (const rank of ['A', 'K', 'Q', 'J', '10']) {
      const c = nextCard(taken, () => 0.5);
      expect(c?.rank).toBe(rank);
      taken.push(c!);
    }
    expect(new Set(taken.slice(0, 4).map((c) => c.suit)).size).toBe(4);
    expect(nextCard(taken)).toBeNull();
  });

  it('reaproveita a carta de quem saiu', () => {
    const taken: Card[] = [
      { rank: 'A', suit: 's' },
      { rank: 'Q', suit: 'h' },
    ];
    expect(nextCard(taken)?.rank).toBe('K');
  });
});

describe('mensagens de sala', () => {
  it('aceita knock, cancel-knock e leave; recusa campos extras', () => {
    expect(parseClientMessage('{"type":"knock"}').ok).toBe(true);
    expect(parseClientMessage('{"type":"cancel-knock"}').ok).toBe(true);
    expect(parseClientMessage('{"type":"leave"}').ok).toBe(true);
    expect(parseClientMessage('{"type":"knock","x":1}').ok).toBe(false);
  });

  it('hello com resumeToken precisa ser hex', () => {
    const base = { type: 'hello', protocolVersion: 1, appVersion: '0.2.0', displayName: 'A' };
    expect(parseClientMessage(JSON.stringify({ ...base, resumeToken: 'abcdef0123' })).ok).toBe(
      true,
    );
    expect(parseClientMessage(JSON.stringify({ ...base, resumeToken: '../x' })).ok).toBe(false);
  });

  it('valida room-state com cartas', () => {
    const msg = {
      type: 'room-state',
      name: 'Sala do Alice',
      members: [
        {
          id: 'aaaaaaaa',
          name: 'Alice',
          card: { rank: 'A', suit: 's' },
          isOwner: true,
          connected: true,
          sharing: false,
          mic: 'on',
          addr: '26.1.2.3',
          profilePort: 47802,
          avatar: null,
          rtt: null,
        },
      ],
    };
    expect(parseServerMessage(JSON.stringify(msg)).ok).toBe(true);
    msg.members[0]!.card.rank = 'Z';
    expect(parseServerMessage(JSON.stringify(msg)).ok).toBe(false);
  });

  it('60 segundos para recusar sozinho', () => {
    expect(KNOCK_TIMEOUT_MS).toBe(60_000);
  });
});

describe('anúncio na rede', () => {
  const base = {
    id: 'abcdef012345',
    name: 'Sala do Alice',
    owner: 'Alice',
    count: 1,
    max: 5,
    port: 47800,
  };

  it('ida e volta', () => {
    const a = parseAnnounce(encodeAnnounce(base));
    expect(a?.name).toBe('Sala do Alice');
    expect(a?.v).toBe(PROTOCOL_VERSION);
  });

  it('ignora lixo, versão diferente e anúncios grandes', () => {
    expect(parseAnnounce(new TextEncoder().encode('oi'))).toBeNull();
    const other = new TextEncoder().encode(JSON.stringify({ t: 'tf-room', v: 999, ...base }));
    expect(parseAnnounce(other)).toBeNull();
    expect(parseAnnounce(new Uint8Array(MAX_ANNOUNCE_BYTES + 1))).toBeNull();
  });
});

describe('contrato IPC da Etapa 3', () => {
  it('tem os canais de sala e o evento de retrato', () => {
    for (const c of [
      'settings:get',
      'settings:set-name',
      'room:create',
      'room:knock',
      'room:answer-knock',
    ]) {
      expect(Object.hasOwn(ipcContract, c)).toBe(true);
    }
    expect(Object.keys(ipcEvents)).toEqual([
      'net:snapshot',
      'rtc:signal',
      'update:state',
      'chat:event',
      'control:state',
      'control:cursor',
      'share:window-state',
      'audio:apps',
      'audio:pcm',
    ]);
  });

  it('retrato vazio é válido', () => {
    const snap = {
      network: { ip: null },
      discovered: [],
      people: [],
      mode: 'idle',
      room: null,
      knocking: null,
      knocks: [],
      notice: null,
    };
    expect(netSnapshotSchema.safeParse(snap).success).toBe(true);
  });
});

describe('Etapa 4: mensagens de vídeo', () => {
  it('versão 6 do protocolo (0.6.0: controle remoto) — não conversa com a 0.5.x e anteriores', async () => {
    const { PROTOCOL_VERSION: v, isCompatibleProtocol } = await import('./index.js');
    expect(v).toBe(6);
    expect(isCompatibleProtocol(5)).toBe(false);
    expect(isCompatibleProtocol(4)).toBe(false);
    expect(isCompatibleProtocol(3)).toBe(false);
  });

  it('foto de perfil: etiqueta de 32 letras e recorte dentro dos limites', async () => {
    const { parseClientMessage } = await import('./index.js');
    const ok = {
      type: 'profile',
      avatar: { hash: 'a'.repeat(32), crop: { x: 0.3, y: -1, zoom: 2 } },
    };
    expect(parseClientMessage(JSON.stringify(ok)).ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ type: 'profile', avatar: null })).ok).toBe(true);
    const badZoom = { ...ok, avatar: { ...ok.avatar, crop: { x: 0, y: 0, zoom: 9 } } };
    expect(parseClientMessage(JSON.stringify(badZoom)).ok).toBe(false);
    const badHash = { ...ok, avatar: { ...ok.avatar, hash: '../etc' } };
    expect(parseClientMessage(JSON.stringify(badHash)).ok).toBe(false);
  });

  it('aceita watch/offer/ice/bye e recusa tipos desconhecidos', () => {
    const to = 'abcdef01';
    const session = 'abcdef0123456789';
    for (const data of [
      { kind: 'watch', session },
      { kind: 'offer', session, sdp: 'v=0' },
      { kind: 'answer', session, sdp: 'v=0' },
      {
        kind: 'ice',
        session,
        candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 },
      },
      { kind: 'bye', session },
      { kind: 'prefs', session, prefs: { maxHeight: 1080, fps: 60 } },
      { kind: 'watch', session, prefs: { maxHeight: 720, fps: 30 } },
    ]) {
      expect(parseClientMessage(JSON.stringify({ type: 'signal', to, data })).ok).toBe(true);
    }
    expect(
      parseClientMessage(JSON.stringify({ type: 'signal', to, data: { kind: 'exec', session } }))
        .ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ type: 'share-state', sharing: true, label: 'Tela 1' }))
        .ok,
    ).toBe(true);
  });
});

describe('qualidade escolhida por quem assiste', () => {
  it('aceita 30/60 quadros e recusa outros valores', () => {
    const msg = (fps: number) =>
      JSON.stringify({
        type: 'signal',
        to: 'abcdef01',
        data: { kind: 'prefs', session: 'abcdef0123456789', prefs: { maxHeight: 1080, fps } },
      });
    expect(parseClientMessage(msg(60)).ok).toBe(true);
    expect(parseClientMessage(msg(30)).ok).toBe(true);
    expect(parseClientMessage(msg(144)).ok).toBe(false);
  });
});

describe('Etapa 5: voz e microfone', () => {
  const session = 'abcdef0123456789';
  const to = 'abcdef01';
  it('aceita as mensagens de voz e recusa as malformadas', () => {
    const cand = {
      candidate: 'candidate:1 1 udp 1 26.1.2.3 5000 typ host',
      sdpMid: '0',
      sdpMLineIndex: 0,
    };
    for (const data of [
      { kind: 'voice-offer', session, sdp: 'v=0' },
      { kind: 'voice-answer', session, sdp: 'v=0' },
      { kind: 'voice-ice', session, candidate: cand },
      { kind: 'voice-bye', session },
    ]) {
      expect(parseClientMessage(JSON.stringify({ type: 'signal', to, data })).ok).toBe(true);
    }
    const huge = 'x'.repeat(40_000);
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'signal', to, data: { kind: 'voice-offer', session, sdp: huge } }),
      ).ok,
    ).toBe(false);
    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'signal',
          to,
          data: { kind: 'voice-offer', session: 'XYZ', sdp: 'v=0' },
        }),
      ).ok,
    ).toBe(false);
  });

  it('estado do microfone: só ligado, mudo ou ensurdecido', () => {
    for (const mic of ['on', 'muted', 'deaf']) {
      expect(parseClientMessage(JSON.stringify({ type: 'mic-state', mic })).ok).toBe(true);
    }
    expect(parseClientMessage(JSON.stringify({ type: 'mic-state', mic: 'loud' })).ok).toBe(false);
  });

  it('participante sem o estado do microfone é recusado (versões antigas)', () => {
    const msg = {
      type: 'room-state',
      name: 'Sala',
      members: [
        {
          id: 'aaaaaaaa',
          name: 'Alice',
          card: { rank: 'A', suit: 's' },
          isOwner: true,
          connected: true,
          sharing: false,
        },
      ],
    };
    expect(parseServerMessage(JSON.stringify(msg)).ok).toBe(false);
  });
});
