import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileServer } from '../net/profile-server';
import { AvatarStore, avatarHash, detectAvatarExt } from './avatars';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 9, 9, 9]);

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'tf-av-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('fotos de perfil (0.4.8)', () => {
  it('reconhece o tipo pela assinatura e recusa o resto', () => {
    expect(detectAvatarExt(PNG)).toBe('png');
    expect(detectAvatarExt(GIF)).toBe('gif');
    expect(detectAvatarExt(new Uint8Array([0xff, 0xd8, 0xff, 0]))).toBe('jpg');
    expect(detectAvatarExt(new TextEncoder().encode('RIFF1234WEBPxx'))).toBe('webp');
    expect(detectAvatarExt(new TextEncoder().encode('<script>'))).toBeNull();
    const store = new AvatarStore(tmp(), log);
    expect(() => store.save(new TextEncoder().encode('não é imagem'))).toThrow(/Formato/);
  });

  it('guarda com a etiqueta e lembra depois de reabrir', () => {
    const dir = tmp();
    const { hash, ext } = new AvatarStore(dir, log).save(GIF);
    expect(hash).toBe(avatarHash(GIF));
    expect(ext).toBe('gif');
    expect(new AvatarStore(dir, log).get(hash)?.ext).toBe('gif');
  });

  it('o balcão entrega só a foto atual; o amigo baixa, confere e guarda', async () => {
    const mine = new AvatarStore(tmp(), log);
    const { hash } = mine.save(PNG);
    let current: string | null = hash;
    const server = new ProfileServer({
      host: '127.0.0.1',
      port: 0,
      store: mine,
      currentHash: () => current,
      log,
    });
    await server.start();
    try {
      const ready = vi.fn();
      const friend = new AvatarStore(tmp(), log, ready);
      expect(await friend.ensure(hash, '127.0.0.1', server.port)).toBe(true);
      expect(friend.get(hash)?.ext).toBe('png');
      expect(ready).toHaveBeenCalledWith(hash);
      // Etiqueta que não é a foto atual: 404, nada guardado.
      const other = avatarHash(GIF);
      expect(await friend.ensure(other, '127.0.0.1', server.port)).toBe(false);
      expect(friend.get(other)).toBeNull();
      // Tirou a foto: o balcão não entrega mais nada.
      current = null;
      const late = new AvatarStore(tmp(), log);
      expect(await late.ensure(hash, '127.0.0.1', server.port)).toBe(false);
    } finally {
      await server.stop();
    }
  });
});
