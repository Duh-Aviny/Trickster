import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { rmSync, mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '@tf/protocol';
import { encodeVersionBeacon, parseVersionBeacon } from '@tf/protocol';
import { compareVersions, parseAndVerifySig, signForTests, UPDATE_PUBLIC_KEY } from './signature';
import { decideNotes, Updater } from './updater';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const keys = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    pub: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    priv: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
};
const K = keys();
const tmp = () => mkdtempSync(join(tmpdir(), 'tf-upd-'));

const waitPhase = async (u: Updater, phases: UpdateState['phase'][]) => {
  for (let i = 0; i < 200; i++) {
    if (phases.includes(u.state().phase)) return u.state();
    await new Promise((r) => setTimeout(r, 20));
  }
  return u.state();
};

describe('carimbo dos instaladores (0.4.10)', () => {
  it('assinatura verdadeira passa; mexer em qualquer campo derruba', () => {
    const sig = signForTests(Buffer.from('abc'), '0.4.11', K.priv);
    expect(parseAndVerifySig(JSON.stringify(sig), K.pub).version).toBe('0.4.11');
    for (const bad of [
      { ...sig, version: '9.9.9' },
      { ...sig, size: sig.size + 1 },
      { ...sig, sha256: 'f'.repeat(64) },
    ]) {
      expect(() => parseAndVerifySig(JSON.stringify(bad), K.pub)).toThrow(/falso/);
    }
    // Outra chave (instalador "pirata").
    const pirata = signForTests(Buffer.from('abc'), '0.4.11', keys().priv);
    expect(() => parseAndVerifySig(JSON.stringify(pirata), K.pub)).toThrow(/falso/);
    expect(() => parseAndVerifySig('{', K.pub)).toThrow(/ilegível/);
    expect(() => parseAndVerifySig('{"format":"x"}', K.pub)).toThrow(/formato/);
  });

  it('o script do instalador carimba do mesmo jeito que o app confere', () => {
    const dir = tmp();
    const exe = join(dir, 'Trickster-Instalador-1.2.3.exe');
    writeFileSync(exe, Buffer.from('instalador de teste'));
    const keyFile = join(dir, 'k.pem');
    writeFileSync(keyFile, K.priv);
    execFileSync(process.execPath, [
      resolve(__dirname, '../../../build/sign-update.mjs'),
      exe,
      '1.2.3',
      keyFile,
    ]);
    const sig = parseAndVerifySig(readFileSync(`${exe}.sig`, 'utf8'), K.pub);
    expect(sig).toMatchObject({ version: '1.2.3', size: 19 });
  });

  it('a chave pública dentro do app é a do projeto (formato válido)', () => {
    expect(UPDATE_PUBLIC_KEY).toContain('BEGIN PUBLIC KEY');
    const sig = signForTests(Buffer.from('x'), '1.0.0', K.priv);
    // Carimbo de outra chave nunca passa na chave do app.
    expect(() => parseAndVerifySig(JSON.stringify(sig))).toThrow(/falso/);
  });

  it('compara versões', () => {
    expect(compareVersions('0.4.10', '0.4.9')).toBeGreaterThan(0);
    expect(compareVersions('0.4.9', '0.4.10')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  });
});

describe('GitHub Releases', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  function scenario(mode = 'ok') {
    const dir = tmp();
    dirs.push(dir);
    const data = Buffer.from('hello');
    const key = mode === 'fake' ? keys().priv : K.priv;
    const sig = signForTests(data, mode === 'wrong' ? '0.9.0' : '0.8.0', key);
    const name = 'Trickster-Instalador-0.8.0.exe';
    const request = vi.fn(async (url: string) => {
      if (url.endsWith('/latest')) {
        if (mode === '404') return new Response(null, { status: 404 });
        if (mode === 'offline') throw new Error('offline');
        return Response.json({
          tag_name: mode === 'old' ? 'v0.6.0' : 'v0.8.0',
          draft: false,
          prerelease: false,
          assets:
            mode === 'missing'
              ? []
              : [
                  { name, size: 5 },
                  { name: name + '.sig', size: 300 },
                ],
        });
      }
      if (mode === 'redirect') return Response.redirect('https://example.org/');
      if (url.endsWith('.sig'))
        return mode === 'huge' ? new Response('x'.repeat(5000)) : Response.json(sig);
      return new Response(
        mode === 'altered'
          ? 'hallo'
          : mode === 'short'
            ? 'abc'
            : mode === 'long'
              ? 'abcdef'
              : 'hello',
      );
    });
    const u = new Updater({
      dir,
      log,
      currentVersion: '0.7.0',
      publicKeyPem: K.pub,
      dryRun: true,
      request,
      onState: () => {},
      quit: vi.fn(),
      showNotes: false,
    });
    return { dir, request, u };
  }
  it('consulta sem baixar, confere a assinatura e impede downloads duplicados', async () => {
    const { dir, request, u } = scenario();
    expect((await u.check()).available?.version).toBe('0.8.0');
    expect(request).toHaveBeenCalledTimes(1);
    u.start();
    u.start();
    expect((await waitPhase(u, ['installing', 'error'])).phase).toBe('installing');
    expect(request).toHaveBeenCalledTimes(3);
    expect(readFileSync(join(dir, readdirSync(dir)[0]!), 'utf8')).toBe('hello');
  });
  it.each(['404', 'old'])('ignora %s', async (mode) => {
    const { u, request } = scenario(mode);
    expect((await u.check()).available).toBeNull();
    u.start();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it.each(['fake', 'wrong', 'redirect', 'huge', 'short', 'long', 'altered', 'missing', 'offline'])(
    'falha com segurança em %s',
    async (mode) => {
      const { u, dir, request } = scenario(mode);
      await u.check();
      u.start();
      expect((await waitPhase(u, ['error', 'installing'])).phase).toBe('error');
      expect(readdirSync(dir)).toEqual([]);
      if (mode === 'redirect' || mode === 'fake') expect(request).toHaveBeenCalledTimes(2);
    },
  );
});

describe('novidades ao abrir (0.4.10)', () => {
  it('mostra quando a versão subiu, não na primeira instalação nem repetido', () => {
    const f = join(tmp(), 'v.json');
    expect(decideNotes(f, '0.4.10', { updatedFlag: false, existingUser: false })).toBe(false);
    expect(decideNotes(f, '0.4.10', { updatedFlag: false, existingUser: true })).toBe(false);
    expect(decideNotes(f, '0.4.11', { updatedFlag: false, existingUser: true })).toBe(true);
    expect(decideNotes(f, '0.4.11', { updatedFlag: false, existingUser: true })).toBe(false);
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ version: '0.4.11' });
  });

  it('quem já usava (atualizou na mão da 0.4.9) vê as novidades', () => {
    const f = join(tmp(), 'v.json');
    expect(existsSync(f)).toBe(false);
    expect(decideNotes(f, '0.4.10', { updatedFlag: false, existingUser: true })).toBe(true);
  });

  it('aberto pelo instalador do botão: sempre mostra', () => {
    const f = join(tmp(), 'v.json');
    decideNotes(f, '0.4.11', { updatedFlag: false, existingUser: true });
    expect(decideNotes(f, '0.4.11', { updatedFlag: true, existingUser: true })).toBe(true);
  });
});

describe('aviso de versão (0.4.10)', () => {
  it('ida e volta; aceita campos novos do futuro; recusa lixo', () => {
    const buf = encodeVersionBeacon({
      id: 'abcd1234',
      name: 'Alice',
      app: '0.4.10',
      offer: { version: '0.4.11', port: 47802, size: 1000 },
    });
    expect(parseVersionBeacon(buf)?.offer?.version).toBe('0.4.11');
    const future = new TextEncoder().encode(
      JSON.stringify({ t: 'tf-ver', f: 1, id: 'abcd1234', name: 'A', app: '0.9.0', novo: 1 }),
    );
    expect(parseVersionBeacon(future)?.app).toBe('0.9.0');
    expect(parseVersionBeacon(new TextEncoder().encode('{"t":"tf-ver","f":2}'))).toBeNull();
    expect(parseVersionBeacon(new TextEncoder().encode('lixo'))).toBeNull();
  });
});
