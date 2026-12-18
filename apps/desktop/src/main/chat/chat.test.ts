import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isBlockedFileName,
  settingsSchema,
  type ChatEvent,
  type NetSnapshot,
  type StoredAvatar,
} from '@tf/protocol';
import { AvatarStore } from '../profile/avatars';
import { RoomService } from '../net/room-service';
import { SettingsStore } from '../net/settings';
import {
  ChatFileError,
  ChatHostFiles,
  ChatUploads,
  cleanFileName,
  detectKind,
  freeName,
} from './files';
import { safeExternalUrl, serveLocalFile } from './serve';

/** 0.5.0 (Etapa 5.14): Minhas fotos, nome da sala e arquivos/chat no processo principal. */

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const tmp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), p));
  cleanups.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
};
const waitFor = async (cond: () => boolean, ms = 5000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('condição não aconteceu');
    await new Promise((r) => setTimeout(r, 20));
  }
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);
const MP4 = Buffer.from([
  0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0,
]);

describe('tipo e nome dos arquivos do chat', () => {
  it('descobre o tipo pelo conteúdo (não pelo nome) e barra programas disfarçados', () => {
    expect(detectKind(PNG)).toEqual({ kind: 'image', mime: 'image/png' });
    expect(detectKind(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toEqual({
      kind: 'gif',
      mime: 'image/gif',
    });
    expect(detectKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toMatchObject({ kind: 'image' });
    expect(detectKind(MP4)).toEqual({ kind: 'video', mime: 'video/mp4' });
    expect(detectKind(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]))).toMatchObject({ kind: 'video' });
    expect(detectKind(new TextEncoder().encode('%PDF-1.7'))).toEqual({ kind: 'file', mime: '' });
    expect(detectKind(new Uint8Array([0x4d, 0x5a, 0x90, 0]))).toBe('blocked');
    expect(detectKind(new Uint8Array([0x7f, 0x45, 0x4c, 0x46]))).toBe('blocked');
  });

  it('nomes bloqueados: programas e scripts (ZIP passa)', () => {
    for (const n of [
      'setup.exe',
      'a.BAT',
      'x.ps1',
      'y.msi',
      'z.vbs',
      'atalho.lnk',
      'virus.exe. ',
    ]) {
      expect(isBlockedFileName(n)).toBe(true);
    }
    for (const n of ['fotos.zip', 'doc.pdf', 'exe', 'meu.exe.txt', 'video.mp4']) {
      expect(isBlockedFileName(n)).toBe(false);
    }
  });

  it('nome seguro: sem pastas, sem caracteres proibidos, tamanho limitado', () => {
    expect(cleanFileName('C:\\Users\\x\\foto.png')).toBe('foto.png');
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('a:b*c?.txt')).toBe('a_b_c_.txt');
    expect(cleanFileName('...')).toBe('arquivo');
    expect([...cleanFileName('a'.repeat(300) + '.png')].length).toBe(200);
    expect(cleanFileName('a'.repeat(300) + '.png').endsWith('.png')).toBe(true);
  });

  it('nome livre na pasta de destino', () => {
    const d = tmp('tf-free-');
    expect(freeName(d, 'foto.png')).toBe(join(d, 'foto.png'));
    writeFileSync(join(d, 'foto.png'), 'x');
    writeFileSync(join(d, 'foto (1).png'), 'x');
    expect(freeName(d, 'foto.png')).toBe(join(d, 'foto (2).png'));
  });
});

describe('pasta temporária da sala (PC do dono)', () => {
  it('limites: 100 MB por arquivo e total da sala; executável recusado', async () => {
    const d = tmp('tf-host-');
    const host = new ChatHostFiles(join(d, 'sala'), log, 30, 20);
    const src = join(d, 'a.bin');
    writeFileSync(src, Buffer.alloc(15, 1));
    const f = host.addFile(src, 'a.bin', 'aaaa0000aaaa0000');
    expect(f).toMatchObject({ name: 'a.bin', size: 15, kind: 'file' });
    expect(existsSync(src)).toBe(false); // foi movido
    writeFileSync(src, Buffer.alloc(21, 1));
    expect(() => host.addFile(src, 'b.bin', 'x')).toThrow(/grande demais/);
    writeFileSync(src, Buffer.alloc(16, 1));
    expect(() => host.addFile(src, 'c.bin', 'x')).toThrow(/1 GB/);
    expect(() => host.check('setup.exe', 1)).toThrow(ChatFileError);
    writeFileSync(src, Buffer.from([0x4d, 0x5a, 0, 0]));
    expect(() => host.addFile(src, 'foto.jpg', 'x')).toThrow(/Programas/);
    // Só quem mandou pode usar na mensagem.
    expect(host.take(f.id, 'aaaa0000aaaa0000')).toEqual(f);
    expect(host.take(f.id, 'bbbb0000bbbb0000')).toBeNull();
    host.drop([f.id]);
    expect(host.get(f.id)).toBeNull();
    expect(host.usedBytes).toBe(0);
    host.reset();
    expect(existsSync(join(d, 'sala'))).toBe(false);
  });

  it('recebendo pela rede: corta se vier maior que o combinado', async () => {
    const d = tmp('tf-host2-');
    const host = new ChatHostFiles(join(d, 'sala'), log);
    const ok = await host.addStream(Readable.from([PNG]), 'eu.png', PNG.length, 'u');
    expect(ok).toMatchObject({ kind: 'image', mime: 'image/png', size: PNG.length });
    await expect(host.addStream(Readable.from([PNG]), 'x.png', 4, 'u')).rejects.toThrow();
    await expect(host.addStream(Readable.from([PNG]), 'x.png', 99, 'u')).rejects.toThrow(/metade/);
    expect(readdirSync(join(d, 'sala'))).toEqual([ok.id]);
  });
});

describe('arquivos mandados pela interface em pedaços', () => {
  it('junta os pedaços, confere o tamanho e cancela', async () => {
    const d = tmp('tf-up-');
    const up = new ChatUploads(join(d, 'enviando'));
    const id = up.begin('foto.png', 10);
    await up.chunk(id, new Uint8Array([1, 2, 3, 4, 5]));
    await up.chunk(id, new Uint8Array([6, 7, 8, 9, 10]));
    const done = up.finish(id);
    expect(readFileSync(done.path)).toEqual(Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
    expect(() => up.begin('setup.exe', 10)).toThrow(/Programas/);
    expect(() => up.begin('grande.zip', 200 * 1024 * 1024)).toThrow(/grande demais/);
    const id2 = up.begin('x.txt', 3);
    await expect(up.chunk(id2, new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(/maior/);
    const id3 = up.begin('y.txt', 3);
    await up.chunk(id3, new Uint8Array([1]));
    expect(() => up.finish(id3)).toThrow(/metade/);
  });
});

describe('entrega para a interface e links', () => {
  it('vídeo em pedaços (Range) e arquivo inteiro', async () => {
    const d = tmp('tf-serve-');
    const p = join(d, 'v');
    writeFileSync(p, Buffer.from('0123456789'));
    const full = serveLocalFile(p, 'video/mp4', null);
    expect(full.status).toBe(200);
    expect(await full.text()).toBe('0123456789');
    const part = serveLocalFile(p, 'video/mp4', 'bytes=2-5');
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await part.text()).toBe('2345');
    expect(await serveLocalFile(p, 'video/mp4', 'bytes=7-').text()).toBe('789');
    expect(await serveLocalFile(p, 'video/mp4', 'bytes=-3').text()).toBe('789');
    expect(serveLocalFile(p, 'video/mp4', 'bytes=20-').status).toBe(416);
  });

  it('só links da web abrem no navegador', () => {
    expect(safeExternalUrl('https://youtube.com/watch?v=1')).toBe('https://youtube.com/watch?v=1');
    expect(safeExternalUrl('http://26.1.2.3:8080/')).toBe('http://26.1.2.3:8080/');
    for (const bad of [
      'file:///C:/x',
      'javascript:alert(1)',
      'C:\\x',
      'ms-settings:',
      'https://a:b@x.com',
    ]) {
      expect(safeExternalUrl(bad)).toBeNull();
    }
  });
});

describe('Minhas fotos e nome da sala (ajustes guardados)', () => {
  it('guarda até 12, a mais recente primeiro, sem repetir; recorte atualiza; tirar; nome da sala', () => {
    const d = tmp('tf-set-');
    const st = new SettingsStore(join(d, 'settings.json'));
    const photo = (i: number): StoredAvatar => ({
      hash: i.toString(16).padStart(32, '0'),
      ext: 'png',
      crop: { x: 0, y: 0, zoom: 1 },
    });
    for (let i = 1; i <= 12; i++) expect(st.keepPhoto(photo(i))).not.toBeNull();
    expect(st.get().myPhotos[0]?.hash).toBe(photo(12).hash);
    expect(st.keepPhoto(photo(13))).toBeNull(); // cheia
    expect(st.keepPhoto({ ...photo(3), crop: { x: 0.5, y: 0, zoom: 2 } })).not.toBeNull();
    expect(st.get().myPhotos).toHaveLength(12);
    expect(st.get().myPhotos[0]).toMatchObject({ hash: photo(3).hash, crop: { zoom: 2 } });
    st.updatePhotoCrop(photo(5).hash, { x: 0, y: 0.3, zoom: 3 });
    expect(st.get().myPhotos.find((p) => p.hash === photo(5).hash)?.crop.zoom).toBe(3);
    st.forgetPhoto(photo(5).hash);
    expect(st.get().myPhotos).toHaveLength(11);
    st.setRoomName('Cinema do Alice');
    // Guardado no arquivo: abrir de novo lembra.
    const again = new SettingsStore(join(d, 'settings.json'));
    expect(again.get().roomName).toBe('Cinema do Alice');
    expect(again.get().myPhotos).toHaveLength(11);
    expect(settingsSchema.parse({ displayName: 'x' })).toMatchObject({
      myPhotos: [],
      roomName: null,
    });
  });

  it('fotos de "Minhas fotos" nunca saem na limpeza das fotos guardadas', () => {
    const d = tmp('tf-pin-');
    const pinned = new Set<string>();
    const store = new AvatarStore(
      d,
      log,
      () => {},
      (h) => pinned.has(h),
    );
    const mk = (i: number) => {
      const b = new Uint8Array(12);
      b.set([0x89, 0x50, 0x4e, 0x47]);
      new DataView(b.buffer).setUint32(8, i);
      return b;
    };
    const first = store.save(mk(0));
    pinned.add(first.hash);
    for (let i = 1; i <= 125; i++) store.save(mk(i));
    expect(store.get(first.hash)).not.toBeNull();
  });
});

// ── Ponta a ponta: duas cópias do RoomService no mesmo PC ─────────────────────

function makeService(name: string, listen: number, send: number, roomName: string | null = null) {
  let last: NetSnapshot | null = null;
  const events: ChatEvent[] = [];
  const dir = tmp('tf-chat-svc-');
  const avatars = new AvatarStore(join(dir, 'av'), log);
  const svc = new RoomService({
    appVersion: '0.5.0',
    log,
    avatars,
    getAvatar: () => null,
    profilePort: 0,
    getDisplayName: () => name,
    getRoomName: () => roomName,
    chatDir: join(dir, 'chat'),
    onChat: (e) => events.push(e),
    findNetwork: () => ({ name: 'dev', address: '127.0.0.1', broadcast: '127.0.0.1' }),
    discoveryListenPort: listen,
    discoveryTargets: () => [{ address: '127.0.0.1', port: send }],
    roomServerPort: 0,
    onSnapshot: (s) => {
      last = s;
    },
  });
  cleanups.push(() => svc.shutdown());
  return { svc, dir, events, snap: () => last ?? svc.snapshot() };
}
const cidOf = (n: number) => n.toString(16).padStart(16, 'c');

describe('chat entre duas cópias (dono + quem entrou)', () => {
  it('nome padrão da sala, mensagens, arquivo pelo balcão, salvar, histórico para quem entra depois', async () => {
    const alice = makeService('Alice', 47_961, 47_962, 'Cinema do Alice');
    const star = makeService('Beto', 47_962, 47_961);
    await alice.svc.start();
    await star.svc.start();
    expect((await alice.svc.createRoom()).ok).toBe(true);
    expect(alice.snap().room?.name).toBe('Cinema do Alice');

    // O dono escreve antes de alguém entrar; o Beto entra e recebe o histórico.
    expect(
      alice.svc.chatAction({
        type: 'chat-send',
        cid: cidOf(1),
        text: 'bem-vindos',
        files: [],
        mentions: [],
      }).ok,
    ).toBe(true);
    await waitFor(() => star.snap().discovered.length === 1);
    expect(star.svc.knock(star.snap().discovered[0]!.key).ok).toBe(true);
    await waitFor(() => star.svc.chatHistory().length === 1);
    expect(star.events.find((e) => e.kind === 'reset')).toMatchObject({
      messages: [{ text: 'bem-vindos', name: 'Alice' }],
    });

    // Beto responde marcando o Alice.
    const aliceId = alice.snap().room!.members.find((m) => m.isMe)!.id;
    star.svc.chatAction({
      type: 'chat-send',
      cid: cidOf(2),
      text: '@Alice chegou',
      files: [],
      mentions: [aliceId],
    });
    await waitFor(() => alice.svc.chatHistory().length === 2);
    expect(alice.svc.chatHistory()[1]).toMatchObject({ name: 'Beto', mentions: [aliceId] });
    expect(star.events.some((e) => e.kind === 'upsert' && e.cid === cidOf(2))).toBe(true);

    // Beto manda uma imagem: vai pelo balcão do dono (HTTP) e aparece para os dois.
    const tmpFile = join(star.dir, 'foto.png');
    writeFileSync(tmpFile, PNG);
    const file = await star.svc.chatUpload(tmpFile, 'foto.png');
    expect(file).toMatchObject({ name: 'foto.png', kind: 'image', size: PNG.length });
    star.svc.chatAction({
      type: 'chat-send',
      cid: cidOf(3),
      text: '',
      files: [file.id],
      mentions: [],
    });
    await waitFor(() => alice.svc.chatHistory().length === 3);
    expect(alice.svc.chatLocalPath(file.id)?.mime).toBe('image/png');
    // Do lado do Beto, a cópia é baixada para mostrar.
    const local = await star.svc.chatMedia(file.id);
    expect(readFileSync(local)).toEqual(PNG);
    // "Salvar" copia para a pasta escolhida (Downloads no app) com nome livre.
    const dl = tmp('tf-dl-');
    const saved1 = await star.svc.chatSave(file.id, dl);
    const saved2 = await alice.svc.chatSave(file.id, dl);
    expect(saved1).toBe(join(dl, 'foto.png'));
    expect(saved2).toBe(join(dl, 'foto (1).png'));

    // Arquivo bloqueado e arquivo de outra pessoa não passam.
    const exe = join(star.dir, 'jogo.zip');
    writeFileSync(exe, Buffer.from([0x4d, 0x5a, 1, 2]));
    await expect(star.svc.chatUpload(exe, 'jogo.zip')).rejects.toThrow(/Programas/);

    // Sinal de conexão: o atraso do Beto chega para o dono.
    await waitFor(
      () => alice.snap().room?.members.find((m) => m.name === 'Beto')?.rtt !== null,
      9000,
    );

    // Beto sai: o chat dele some; a sala continua com o histórico.
    await star.svc.leave();
    expect(star.svc.chatHistory()).toEqual([]);
    expect(star.events.at(-1)).toEqual({ kind: 'reset', messages: [] });
    expect(alice.svc.chatHistory()).toHaveLength(3);

    // Dono fecha: tudo some, inclusive os arquivos temporários.
    await alice.svc.leave();
    expect(alice.svc.chatHistory()).toEqual([]);
    expect(existsSync(join(alice.dir, 'chat', 'sala'))).toBe(false);
  }, 30_000);
});
