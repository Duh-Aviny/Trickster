import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { AVATAR_MAX_BYTES } from '@tf/protocol';
import type { Logger } from '../logger';

export type AvatarExt = 'png' | 'jpg' | 'webp' | 'gif';

export const AVATAR_MIME: Record<AvatarExt, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

/** Quantas fotos de outras pessoas ficam guardadas (as mais antigas saem). */
const MAX_CACHED = 120;
/** Depois de uma falha, espera isto antes de tentar baixar a mesma foto de novo. */
const RETRY_MS = 30_000;
const FETCH_TIMEOUT_MS = 20_000;

/** Descobre o tipo pela "assinatura" do arquivo (não confia no nome). */
export function detectAvatarExt(b: Uint8Array): AvatarExt | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return 'png';
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) {
    return 'gif';
  }
  if (
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  ) {
    return 'webp';
  }
  return null;
}

/** Etiqueta da foto: resumo (SHA-256) do arquivo, 32 letras. Muda se o arquivo mudar. */
export function avatarHash(b: Uint8Array): string {
  return createHash('sha256').update(b).digest('hex').slice(0, 32);
}

export interface AvatarFile {
  path: string;
  ext: AvatarExt;
}

/**
 * Fotos de perfil guardadas no computador (0.4.8): a minha e as dos amigos, cada uma com o
 * nome = etiqueta. Fotos de amigos são baixadas do "balcãozinho" deles (PROFILE_PORT) uma
 * vez por etiqueta, conferidas (tipo e etiqueta) e guardadas.
 */
export class AvatarStore {
  private readonly files = new Map<string, AvatarFile>();
  private readonly pending = new Map<string, Promise<boolean>>();
  private readonly failedAt = new Map<string, number>();

  constructor(
    private readonly dir: string,
    private readonly log: Logger,
    private readonly onReady: (hash: string) => void = () => {},
    /** 0.5.0: fotos que nunca saem na limpeza (a minha atual e as de "Minhas fotos"). */
    private readonly isPinned: (hash: string) => boolean = () => false,
  ) {
    try {
      mkdirSync(dir, { recursive: true });
      for (const name of readdirSync(dir)) {
        const m = /^([a-f0-9]{32})\.(png|jpg|webp|gif)$/.exec(name);
        if (m?.[1]) this.files.set(m[1], { path: join(dir, name), ext: m[2] as AvatarExt });
      }
    } catch (err) {
      log.warn('[perfil] não foi possível ler a pasta de fotos', String(err));
    }
  }

  get(hash: string): AvatarFile | null {
    return this.files.get(hash) ?? null;
  }

  /** Guarda bytes já conferidos. Devolve a etiqueta e o tipo. */
  save(bytes: Uint8Array): { hash: string; ext: AvatarExt } {
    const ext = detectAvatarExt(bytes);
    if (!ext) throw new Error('Formato de imagem não reconhecido (use PNG, JPG, WebP ou GIF).');
    if (bytes.byteLength > AVATAR_MAX_BYTES)
      throw new Error('Arquivo grande demais (máximo 15 MB).');
    const hash = avatarHash(bytes);
    if (!this.files.has(hash)) {
      const path = join(this.dir, `${hash}.${ext}`);
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, bytes);
      renameSync(tmp, path);
      this.files.set(hash, { path, ext });
      this.prune(hash);
    }
    return { hash, ext };
  }

  /**
   * Garante a foto de um amigo: se não tem, baixa de http://host:port/avatar/<hash>.
   * Devolve true quando a foto já está guardada. Nunca lança exceção.
   */
  ensure(hash: string, host: string, port: number): Promise<boolean> {
    if (this.files.has(hash)) return Promise.resolve(true);
    if (!host || !port) return Promise.resolve(false);
    const running = this.pending.get(hash);
    if (running) return running;
    const failed = this.failedAt.get(hash);
    if (failed && Date.now() - failed < RETRY_MS) return Promise.resolve(false);
    const p = this.download(hash, host, port)
      .then((bytes) => {
        if (avatarHash(bytes) !== hash) throw new Error('etiqueta não confere');
        this.save(bytes);
        this.failedAt.delete(hash);
        this.onReady(hash);
        return true;
      })
      .catch((err: unknown) => {
        this.failedAt.set(hash, Date.now());
        this.log.warn('[perfil] não foi possível baixar uma foto', { host, err: String(err) });
        return false;
      })
      .finally(() => this.pending.delete(hash));
    this.pending.set(hash, p);
    return p;
  }

  private download(hash: string, host: string, port: number): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const req = request(
        { host, port, path: `/avatar/${hash}`, method: 'GET', timeout: FETCH_TIMEOUT_MS },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            reject(new Error(`resposta ${res.statusCode}`));
            return;
          }
          const chunks: Buffer[] = [];
          let total = 0;
          res.on('data', (c: Buffer) => {
            total += c.length;
            if (total > AVATAR_MAX_BYTES) {
              req.destroy(new Error('arquivo grande demais'));
              return;
            }
            chunks.push(c);
          });
          res.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
          res.on('error', reject);
        },
      );
      req.on('timeout', () => req.destroy(new Error('demorou demais')));
      req.on('error', reject);
      req.end();
    });
  }

  /** Mantém só as fotos mais recentes (a que acabou de chegar nunca sai). */
  private prune(keep: string): void {
    if (this.files.size <= MAX_CACHED) return;
    const byAge = [...this.files.entries()]
      .filter(([h]) => h !== keep && !this.isPinned(h))
      .map(([h, f]) => ({ h, f, t: existsSync(f.path) ? statSync(f.path).mtimeMs : 0 }))
      .sort((a, b) => a.t - b.t);
    for (const { h, f } of byAge.slice(0, this.files.size - MAX_CACHED)) {
      try {
        unlinkSync(f.path);
      } catch {
        // pode estar em uso; tenta da próxima vez
      }
      this.files.delete(h);
    }
  }
}
