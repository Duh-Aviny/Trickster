import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createSocket } from 'node:dgram';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  encodePresence,
  parseAnnounce,
  parsePresence,
  type NetSnapshot,
  type StoredAvatar,
} from '@tf/protocol';
import { AvatarStore } from '../profile/avatars';
import { devNetworkOverrides } from './dev-overrides';
import { Discovery } from './discovery';
import { broadcastOf, detectRadmin, parseAddress } from './radmin';
import { RoomService } from './room-service';
import { SettingsStore } from './settings';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const waitFor = async (cond: () => boolean, ms = 4000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('condição não aconteceu');
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('Radmin e endereços', () => {
  it('acha a placa pelo nome ou pela faixa 26.x e calcula o "todos da rede"', () => {
    const r = detectRadmin({
      Ethernet: [
        {
          family: 'IPv4',
          address: '192.168.0.5',
          netmask: '255.255.255.0',
          internal: false,
        } as never,
      ],
      'Radmin VPN': [
        {
          family: 'IPv4',
          address: '26.0.0.11',
          netmask: '255.0.0.0',
          internal: false,
        } as never,
      ],
    });
    expect(r).toEqual({
      name: 'Radmin VPN',
      address: '26.0.0.11',
      broadcast: '26.255.255.255',
    });
    expect(detectRadmin({ Ethernet: [] })).toBeNull();
    expect(broadcastOf('192.168.0.5', '255.255.255.0')).toBe('192.168.0.255');
  });

  it('lê o IP digitado pela pessoa', () => {
    expect(parseAddress('26.1.2.3', 47800)).toEqual({ host: '26.1.2.3', port: 47800 });
    expect(parseAddress(' 26.1.2.3:5000 ', 47800)).toEqual({ host: '26.1.2.3', port: 5000 });
    for (const bad of [
      '',
      'abc',
      '26.1.2',
      '999.1.2.3',
      '26.1.2.3:0',
      '26.1.2.3:99999',
      'http://x',
    ]) {
      expect(parseAddress(bad, 47800)).toBeNull();
    }
  });

  it('atalhos de desenvolvimento só valem com IP válido', () => {
    expect(devNetworkOverrides({})).toBeNull();
    expect(devNetworkOverrides({ TF_NET_IP: 'x' })).toBeNull();
    const d = devNetworkOverrides({
      TF_NET_IP: '127.0.0.1',
      TF_DISCOVERY_LISTEN: '5',
      TF_DISCOVERY_SEND: '6,7',
    });
    expect(d?.discoveryListenPort).toBe(5);
    expect(d?.discoveryTargets?.({ name: '', address: '', broadcast: '' })).toHaveLength(2);
  });
});

describe('nome salvo', () => {
  it('começa vazio, salva e relê; arquivo estragado volta ao zero', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tf-'));
    const file = join(dir, 'settings.json');
    expect(new SettingsStore(file).get().displayName).toBeNull();
    new SettingsStore(file).setDisplayName('  Alice ');
    expect(new SettingsStore(file).get().displayName).toBe('Alice');
    expect(JSON.parse(readFileSync(file, 'utf8')).displayName).toBe('Alice');
    writeFileSync(file, '{lixo');
    expect(new SettingsStore(file).get().displayName).toBeNull();
    expect(() => new SettingsStore(file).setDisplayName('')).toThrow();
  });

  it('arquivo da versão antiga (só o nome) continua valendo e ganha os ajustes de som', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tf-'));
    const file = join(dir, 'settings.json');
    writeFileSync(file, JSON.stringify({ displayName: 'Alice' }));
    const s = new SettingsStore(file);
    expect(s.get().displayName).toBe('Alice');
    expect(s.get().audio.uiSounds).toBe(true);
    expect(s.get().audio.noiseReduction).toBe(false);
    s.setAudio({ micSensitivity: -40, uiVolume: 0.2 });
    s.setAppAudio('chrome.exe', false);
    const again = new SettingsStore(file).get();
    expect(again.audio.micSensitivity).toBe(-40);
    expect(again.audio.uiVolume).toBe(0.2);
    expect(again.audio.appAudio).toEqual({ 'chrome.exe': false });
    expect(() => s.setAudio({ uiVolume: 5 })).toThrow();
    // A memória dos programas não cresce sem fim.
    for (let i = 0; i < 250; i++) s.setAppAudio(`app${i}.exe`, true);
    expect(Object.keys(new SettingsStore(file).get().audio.appAudio)).toHaveLength(200);
  });
});

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

describe('busca de salas (UDP)', () => {
  it('uma cópia vê a sala anunciada pela outra e a sala some ao fechar', async () => {
    const a = new Discovery({
      host: '127.0.0.1',
      listenPort: 47_911,
      targets: [{ address: '127.0.0.1', port: 47_912 }],
      log,
      onChange: () => {},
    });
    const b = new Discovery({
      host: '127.0.0.1',
      listenPort: 47_912,
      targets: [{ address: '127.0.0.1', port: 47_911 }],
      log,
      onChange: () => {},
    });
    await a.start();
    await b.start();
    cleanups.push(
      () => a.stop(),
      () => b.stop(),
    );
    a.announce({
      id: 'abcdef0123456789',
      name: 'Sala do Alice',
      owner: 'Alice',
      count: 1,
      max: 5,
      port: 47800,
    });
    await waitFor(() => b.list().length === 1);
    expect(b.list()[0]).toMatchObject({ name: 'Sala do Alice', host: '127.0.0.1', port: 47800 });
    expect(a.list()).toEqual([]); // não lista a própria sala
    a.announce(null);
    await waitFor(() => b.list().length === 0);
  });
});

describe('aba Rede: "estou aqui" (0.4.6)', () => {
  it('cada cópia vê a outra, com a sala onde está; some ao fechar', async () => {
    const alice = makeService('Alice', 47_931, 47_932);
    const star = makeService('Beto', 47_932, 47_931);
    await alice.svc.start();
    await star.svc.start();
    await waitFor(() => alice.snap().people.length === 2 && star.snap().people.length === 2);
    expect(alice.snap().people[0]).toMatchObject({ name: 'Alice', me: true, roomName: null });
    expect(alice.snap().people[1]).toMatchObject({ name: 'Beto', me: false, roomName: null });
    expect((await alice.svc.createRoom()).ok).toBe(true);
    await waitFor(() => star.snap().people.some((p) => p.roomName === 'Sala do Alice'));
    star.setName('Estrela');
    star.svc.nameChanged();
    await waitFor(() => alice.snap().people.some((p) => p.name === 'Estrela'));
    await star.svc.shutdown();
    await waitFor(() => alice.snap().people.length === 1);
  }, 15_000);

  it('versões antigas ignoram o aviso novo, e o anúncio de sala continua igual', () => {
    const buf = encodePresence({ id: 'abcdef0123456789', name: 'Beto', room: null });
    expect(parseAnnounce(buf)).toBeNull();
    expect(parsePresence(buf)).toMatchObject({ t: 'tf-here', name: 'Beto' });
    expect(parsePresence(new TextEncoder().encode('{"t":"tf-here","v":2}'))).toBeNull();
  });
});

function makeService(
  name: string,
  listen: number,
  send: number,
  extra: {
    appVersion?: string;
  } = {},
) {
  let displayName: string | null = name;
  let last: NetSnapshot | null = null;
  let avatar: StoredAvatar | null = null;
  const avatarDir = mkdtempSync(join(tmpdir(), 'tf-net-av-'));
  const ref: { svc: RoomService | null } = { svc: null };
  const avatars = new AvatarStore(avatarDir, log, () => ref.svc?.avatarReady());
  const svc = new RoomService({
    appVersion: extra.appVersion ?? '0.2.0',
    log,
    avatars,
    getAvatar: () => avatar,
    profilePort: 0,
    getDisplayName: () => displayName,
    findNetwork: () => ({ name: 'dev', address: '127.0.0.1', broadcast: '127.0.0.1' }),
    discoveryListenPort: listen,
    discoveryTargets: () => [{ address: '127.0.0.1', port: send }],
    roomServerPort: 0,
    onSnapshot: (s) => {
      last = s;
    },
  });
  ref.svc = svc;
  cleanups.push(async () => {
    await svc.shutdown();
    rmSync(avatarDir, { recursive: true, force: true });
  });
  return {
    svc,
    snap: () => last ?? svc.snapshot(),
    setName: (n: string | null) => {
      displayName = n;
    },
    /** Troca a foto (como o IPC profile:set-avatar faz). */
    setAvatar: (bytes: Uint8Array | null, crop = { x: 0, y: 0, zoom: 1 }) => {
      if (bytes) {
        const { hash, ext } = avatars.save(bytes);
        avatar = { hash, ext, crop };
      } else {
        avatar = null;
      }
      svc.avatarChanged();
    },
  };
}

describe('aviso de versão pela rede', () => {
  it('a Rede mostra versões antigas sem oferecer instaladores', async () => {
    const alice = makeService('Alice', 47_951, 47_952, { appVersion: '0.4.11' });
    const star = makeService('Beto', 47_952, 47_951, { appVersion: '0.4.10' });
    await alice.svc.start();
    await star.svc.start();
    await waitFor(() => star.svc.versions().some((v) => v.name === 'Alice'), 7500);
    expect(star.svc.versions().find((v) => v.name === 'Alice')?.offer).toBeNull();
    // Rede: Beto vê o Alice em dia; o Alice vê o Beto com versão antiga.
    await waitFor(() => alice.snap().people.some((p) => p.name === 'Beto' && p.version));
    expect(alice.snap().people.find((p) => p.name === 'Beto')).toMatchObject({
      version: '0.4.10',
      outdated: true,
    });
    expect(star.snap().people.find((p) => p.name === 'Alice')).toMatchObject({
      version: '0.4.11',
      outdated: false,
    });
    // Quem não manda oferta não tem balcão de atualização.
    const sv = alice.svc.versions().find((x) => x.name === 'Beto')!;
    expect(sv.offer).toBeNull();
  });

  it('versão tão diferente que não entra nas salas ainda aparece na Rede (só pelo aviso)', async () => {
    const alice = makeService('Alice', 47_953, 47_954, { appVersion: '0.4.11' });
    await alice.svc.start();
    const sock = createSocket('udp4');
    await new Promise<void>((r) => sock.bind(0, '127.0.0.1', r));
    const msg = Buffer.from(
      JSON.stringify({ t: 'tf-ver', f: 1, id: 'velho-0001', name: 'Beto', app: '0.4.10' }),
    );
    sock.send(msg, 47_953, '127.0.0.1');
    await waitFor(() => alice.snap().people.some((p) => p.name === 'Beto'));
    expect(alice.snap().people.find((p) => p.name === 'Beto')).toMatchObject({
      version: '0.4.10',
      outdated: true,
      roomName: null,
    });
    sock.close();
  });
});

describe('foto de perfil viaja para os amigos (0.4.8)', () => {
  it('aba Rede e cartas da sala mostram a foto do outro; recorte e "tirar foto" também', async () => {
    const alice = makeService('Alice', 47_941, 47_942);
    const star = makeService('Beto', 47_942, 47_941);
    await alice.svc.start();
    await star.svc.start();
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3, 4]);
    alice.setAvatar(gif, { x: 0.2, y: -0.1, zoom: 1.5 });
    expect(alice.svc.snapshot().people[0]?.avatar).toMatchObject({ gif: true });
    // Aba Rede do Beto: baixou pelo balcão e mostra.
    await waitFor(() => !!star.snap().people.find((p) => p.name === 'Alice')?.avatar);
    const seen = star.snap().people.find((p) => p.name === 'Alice')!.avatar!;
    expect(seen.src).toMatch(/^app:\/\/twisted-fate\/avatar\/[a-f0-9]{32}$/);
    expect(seen.crop).toEqual({ x: 0.2, y: -0.1, zoom: 1.5 });
    // Na sala: a carta do Alice tem a foto para o Beto, e a do Beto para o Alice.
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);
    star.setAvatar(png);
    expect((await alice.svc.createRoom()).ok).toBe(true);
    await waitFor(() => star.snap().discovered.length === 1);
    expect(star.svc.knock(star.snap().discovered[0]!.key).ok).toBe(true);
    await waitFor(() => star.snap().mode === 'member');
    await waitFor(
      () =>
        !!star.snap().room?.members.find((m) => m.name === 'Alice')?.avatar &&
        !!alice.snap().room?.members.find((m) => m.name === 'Beto')?.avatar,
    );
    // Mudou só o recorte: chega sem baixar de novo.
    alice.setAvatar(gif, { x: 0, y: 0, zoom: 3 });
    await waitFor(
      () => star.snap().room?.members.find((m) => m.name === 'Alice')?.avatar?.crop.zoom === 3,
    );
    // Tirou a foto: volta a inicial para todo mundo.
    alice.setAvatar(null);
    await waitFor(() => star.snap().room?.members.find((m) => m.name === 'Alice')?.avatar === null);
  }, 20_000);
});

describe('salas de ponta a ponta (duas cópias no mesmo PC)', () => {
  it('criar → aparecer na lista → entrar direto → cartas → remover → bater → aceitar → fechar', async () => {
    const alice = makeService('Alice', 47_921, 47_922);
    const lucas = makeService('Lucas', 47_922, 47_921);
    await alice.svc.start();
    await lucas.svc.start();

    expect((await alice.svc.createRoom()).ok).toBe(true);
    expect(alice.snap().mode).toBe('owner');
    expect(alice.snap().room?.members[0]).toMatchObject({
      name: 'Alice',
      isMe: true,
      card: { rank: 'A' },
    });

    await waitFor(() => lucas.snap().discovered.length === 1);
    const found = lucas.snap().discovered[0]!;
    expect(found).toMatchObject({
      name: 'Sala do Alice',
      ownerName: 'Alice',
      count: 1,
      mine: false,
    });

    // Sala aberta (D-125): entra direto, o dono não recebe pedido.
    expect(lucas.svc.knock(found.key).ok).toBe(true);
    await waitFor(
      () => lucas.snap().mode === 'member' && (lucas.snap().room?.members.length ?? 0) === 2,
    );
    expect(alice.snap().knocks).toEqual([]);

    // D-126: removido → aviso; para voltar, bate e espera o dono.
    const lucasId = alice.snap().room!.members.find((m) => m.name === 'Lucas')!.id;
    expect(alice.svc.removeMember(lucasId).ok).toBe(true);
    await waitFor(() => lucas.snap().mode === 'idle');
    expect(lucas.snap().notice?.text).toMatch(/tirou você da sala/);
    expect(alice.svc.removeMember(lucasId).ok).toBe(false);
    await waitFor(() => lucas.snap().discovered.length === 1);
    expect(lucas.svc.knock(lucas.snap().discovered[0]!.key).ok).toBe(true);
    await waitFor(() => alice.snap().knocks.length === 1);
    expect(lucas.snap().mode).toBe('knocking');
    expect(lucas.snap().knocking).toEqual({ roomName: 'Sala do Alice', ownerName: 'Alice' });
    expect(alice.svc.answerKnock(alice.snap().knocks[0]!.id, true).ok).toBe(true);
    await waitFor(
      () => lucas.snap().mode === 'member' && (lucas.snap().room?.members.length ?? 0) === 2,
    );
    expect(lucas.snap().room?.members.map((m) => [m.name, m.card.rank, m.isMe])).toEqual([
      ['Alice', 'A', false],
      ['Lucas', 'K', true],
    ]);
    await waitFor(() => lucas.snap().discovered[0]?.count === 2);

    expect(alice.svc.renameRoom('Cinema').ok).toBe(true);
    await waitFor(() => lucas.snap().room?.name === 'Cinema');

    await alice.svc.leave();
    await waitFor(() => lucas.snap().mode === 'idle');
    expect(lucas.snap().notice?.text).toMatch(/fechou a sala/);
    await waitFor(() => lucas.snap().discovered.length === 0);
  });

  it('"entrar pelo IP" entra direto; removido que volta pelo IP é recusado', async () => {
    const alice = makeService('Alice', 47_931, 47_932);
    const bia = makeService('Bia', 47_932, 47_931);
    await alice.svc.start();
    await bia.svc.start();
    await alice.svc.createRoom();
    const port = alice.snap().room!.port;

    expect(bia.svc.knockAddress('lixo').ok).toBe(false);
    expect(bia.svc.knockAddress(`127.0.0.1:${port}`).ok).toBe(true);
    await waitFor(() => bia.snap().mode === 'member');
    const biaId = alice.snap().room!.members.find((m) => m.name === 'Bia')!.id;
    alice.svc.removeMember(biaId);
    await waitFor(() => bia.snap().mode === 'idle');
    expect(bia.svc.knockAddress(`127.0.0.1:${port}`).ok).toBe(true);
    await waitFor(() => alice.snap().knocks.length === 1);
    alice.svc.answerKnock(alice.snap().knocks[0]!.id, false);
    await waitFor(() => bia.snap().mode === 'idle');
    expect(bia.snap().notice?.text).toMatch(/recusou/);
  });

  it('não deixa criar sala sem nome nem bater numa sala que não existe', async () => {
    const x = makeService('X', 47_941, 47_942);
    await x.svc.start();
    x.setName(null);
    expect((await x.svc.createRoom()).ok).toBe(false);
    x.setName('X');
    expect(x.svc.knock('nao-existe').ok).toBe(false);
  });

  it('endereço sem sala → aviso de que não foi possível falar com a sala', async () => {
    const x = makeService('X', 47_951, 47_952);
    await x.svc.start();
    x.svc.knockAddress('127.0.0.1:1');
    await waitFor(() => x.snap().mode === 'idle' && x.snap().notice !== null);
    expect(x.snap().notice?.text).toMatch(/Firewall/);
  });
});

describe('transmissão e mensagens de vídeo entre duas cópias (Etapa 4)', () => {
  it('participante transmite → dono vê; mensagens de vídeo vão e voltam', async () => {
    const alice = makeService('Alice', 47_961, 47_962);
    const lucas = makeService('Lucas', 47_962, 47_961);
    const toAlice: unknown[] = [];
    const toLucas: unknown[] = [];
    (alice.svc as unknown as { opts: { onSignal: unknown } }).opts.onSignal = (
      from: string,
      data: unknown,
    ) => toAlice.push({ from, data });
    (lucas.svc as unknown as { opts: { onSignal: unknown } }).opts.onSignal = (
      from: string,
      data: unknown,
    ) => toLucas.push({ from, data });
    await alice.svc.start();
    await lucas.svc.start();
    expect(alice.svc.setSharing(true, 'Tela 1').ok).toBe(false); // sem sala não dá para transmitir
    await alice.svc.createRoom();
    await waitFor(() => lucas.snap().discovered.length === 1);
    lucas.svc.knock(lucas.snap().discovered[0]!.key);
    await waitFor(
      () => lucas.snap().mode === 'member' && (lucas.snap().room?.members.length ?? 0) === 2,
    );

    expect(lucas.svc.setSharing(true, 'Tela 1').ok).toBe(true);
    await waitFor(
      () => alice.snap().room?.members.find((m) => m.name === 'Lucas')?.sharing === true,
    );
    expect(alice.snap().room?.members.find((m) => m.name === 'Lucas')?.shareLabel).toBe('Tela 1');

    const ownerId = lucas.snap().room!.members.find((m) => m.isOwner)!.id;
    const lucasId = alice.snap().room!.members.find((m) => m.name === 'Lucas')!.id;
    const session = 'abcdef0123456789';
    expect(alice.svc.sendSignal(lucasId, { kind: 'watch', session }).ok).toBe(true);
    await waitFor(() => toLucas.length === 1);
    expect(toLucas[0]).toEqual({ from: ownerId, data: { kind: 'watch', session } });
    expect(lucas.svc.sendSignal(ownerId, { kind: 'offer', session, sdp: 'v=0' }).ok).toBe(true);
    await waitFor(() => toAlice.length === 1);
    expect(toAlice[0]).toEqual({ from: lucasId, data: { kind: 'offer', session, sdp: 'v=0' } });

    lucas.svc.setSharing(false);
    await waitFor(
      () => alice.snap().room?.members.find((m) => m.name === 'Lucas')?.sharing === false,
    );
  });
});
