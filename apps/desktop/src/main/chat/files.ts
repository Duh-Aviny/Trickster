import { randomBytes } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { request } from 'node:http';
import { posix, extname, join } from 'node:path';
import type { Readable } from 'node:stream';
import {
  CHAT_FILE_MAX_BYTES,
  CHAT_FILE_NAME_MAX,
  CHAT_ROOM_FILES_MAX_BYTES,
  isBlockedFileName,
  type ChatFile,
  type ChatFileKind,
} from '@tf/protocol';
import type { Logger } from '../logger';

/**
 * Arquivos do chat (0.5.0, D-190).
 * - No PC do dono: pasta temporária da sala (ChatHostFiles). Tudo é apagado quando a sala
 *   fecha, e o que sobrar de uma queda do programa é limpo na próxima abertura.
 * - No PC de quem entrou: cópia das imagens/vídeos para mostrar (ChatMediaCache), apagada ao
 *   sair da sala.
 * Nenhum arquivo é aberto sozinho: "Salvar" só copia para a pasta Downloads.
 */

export class ChatFileError extends Error {}

const newId = () => randomBytes(8).toString('hex');

/** Nome seguro para mostrar e salvar (sem barras, dois-pontos, caracteres de controle). */
export function cleanFileName(name: string): string {
  const base = posix
    .basename(name.replace(/\\/g, '/'))
    .replace(/[\p{Cc}\\/:*?"<>|]/gu, '_')
    .replace(/^[.\s]+/, '')
    .trim();
  const chars = [...(base || 'arquivo')];
  if (chars.length <= CHAT_FILE_NAME_MAX) return chars.join('');
  const ext = extname(base).slice(0, 20);
  return chars.slice(0, CHAT_FILE_NAME_MAX - ext.length).join('') + ext;
}

/** Descobre o tipo olhando o começo do arquivo (não confia no nome). */
export function detectKind(head: Uint8Array): { kind: ChatFileKind; mime: string } | 'blocked' {
  const b = head;
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  // Programas do Windows ("MZ") e do Linux (ELF) nunca passam, mesmo com outro nome.
  if (at(0, 0x4d, 0x5a) || at(0, 0x7f, 0x45, 0x4c, 0x46)) return 'blocked';
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return { kind: 'image', mime: 'image/png' };
  if (at(0, 0xff, 0xd8, 0xff)) return { kind: 'image', mime: 'image/jpeg' };
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return { kind: 'gif', mime: 'image/gif' };
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) {
    return { kind: 'image', mime: 'image/webp' };
  }
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return { kind: 'video', mime: 'video/webm' };
  if (at(4, 0x66, 0x74, 0x79, 0x70)) {
    // "ftyp": MP4/MOV. HEIC também usa ftyp, mas não é vídeo.
    const brand = String.fromCharCode(...b.slice(8, 12));
    if (/^(heic|heix|mif1|msf1|avif)$/.test(brand)) return { kind: 'file', mime: '' };
    return { kind: 'video', mime: 'video/mp4' };
  }
  return { kind: 'file', mime: '' };
}

function readHead(path: string): Uint8Array {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(16);
    const n = readSync(fd, buf, 0, 16, 0);
    return new Uint8Array(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
}

interface HostEntry {
  meta: ChatFile;
  path: string;
  uploader: string;
}

/** Pasta temporária da sala, no PC do dono. */
export class ChatHostFiles {
  private readonly files = new Map<string, HostEntry>();
  private total = 0;
  private reserved = 0;

  constructor(
    private readonly dir: string,
    private readonly log: Logger,
    private readonly roomMax = CHAT_ROOM_FILES_MAX_BYTES,
    private readonly fileMax = CHAT_FILE_MAX_BYTES,
  ) {}

  /** Apaga tudo (sala abriu ou fechou; programa abriu depois de uma queda). */
  reset(): void {
    this.files.clear();
    this.total = 0;
    this.reserved = 0;
    try {
      rmSync(this.dir, { recursive: true, force: true });
    } catch (err) {
      this.log.warn('[chat] não foi possível limpar a pasta temporária', String(err));
    }
  }

  get usedBytes(): number {
    return this.total;
  }

  /** Confere nome e espaço antes de receber (mensagem amigável se não der). */
  check(name: string, size: number): void {
    if (isBlockedFileName(name)) {
      throw new ChatFileError(
        'Programas e scripts não podem ser mandados no chat. Compacte em ZIP para mandar.',
      );
    }
    if (size > this.fileMax) throw new ChatFileError('Arquivo grande demais (máximo 100 MB).');
    if (this.total + this.reserved + size > this.roomMax) {
      throw new ChatFileError('A sala já tem 1 GB de arquivos. Apague alguns para mandar mais.');
    }
  }

  /** Guarda um arquivo que já está inteiro no disco (o dono mandando). Move o arquivo. */
  addFile(tempPath: string, name: string, uploader: string): ChatFile {
    const size = statSync(tempPath).size;
    const clean = cleanFileName(name);
    this.check(clean, size);
    const type = detectKind(readHead(tempPath));
    if (type === 'blocked') {
      throw new ChatFileError(
        'Programas e scripts não podem ser mandados no chat. Compacte em ZIP para mandar.',
      );
    }
    mkdirSync(this.dir, { recursive: true });
    const id = newId();
    const path = join(this.dir, id);
    try {
      renameSync(tempPath, path);
    } catch {
      copyFileSync(tempPath, path);
      unlinkSync(tempPath);
    }
    return this.register(id, path, clean, size, type, uploader);
  }

  /**
   * Recebe um arquivo pela rede (quem entrou mandando pelo balcão do dono), contando os bytes:
   * passou do tamanho anunciado ou do limite, corta.
   */
  async addStream(src: Readable, name: string, size: number, uploader: string): Promise<ChatFile> {
    const clean = cleanFileName(name);
    this.check(clean, size);
    mkdirSync(this.dir, { recursive: true });
    const id = newId();
    const path = join(this.dir, id);
    this.reserved += size;
    try {
      await new Promise<void>((resolve, reject) => {
        let got = 0;
        const out = createWriteStream(path);
        src.on('data', (c: Buffer) => {
          got += c.length;
          if (got > size) src.destroy(new ChatFileError('O arquivo veio maior que o combinado.'));
        });
        src.on('error', (e) => {
          out.destroy();
          reject(e);
        });
        out.on('error', reject);
        out.on('finish', () => {
          if (got !== size) reject(new ChatFileError('O arquivo chegou pela metade.'));
          else resolve();
        });
        src.pipe(out);
      });
    } catch (err) {
      try {
        unlinkSync(path);
      } catch {
        // pode nem ter sido criado
      }
      throw err;
    } finally {
      this.reserved -= size;
    }
    const type = detectKind(readHead(path));
    if (type === 'blocked') {
      unlinkSync(path);
      throw new ChatFileError(
        'Programas e scripts não podem ser mandados no chat. Compacte em ZIP para mandar.',
      );
    }
    return this.register(id, path, clean, size, type, uploader);
  }

  private register(
    id: string,
    path: string,
    name: string,
    size: number,
    type: { kind: ChatFileKind; mime: string },
    uploader: string,
  ): ChatFile {
    const meta: ChatFile = { id, name, size, kind: type.kind, mime: type.mime };
    this.files.set(id, { meta, path, uploader });
    this.total += size;
    this.log.info('[chat] arquivo recebido', { kind: type.kind, kb: Math.round(size / 1024) });
    return meta;
  }

  /** Para a mensagem: o arquivo existe e foi mandado por esta pessoa? */
  take(id: string, uploader: string): ChatFile | null {
    const e = this.files.get(id);
    return e && e.uploader === uploader ? e.meta : null;
  }

  get(id: string): { path: string; meta: ChatFile } | null {
    const e = this.files.get(id);
    return e && existsSync(e.path) ? { path: e.path, meta: e.meta } : null;
  }

  drop(ids: string[]): void {
    for (const id of ids) {
      const e = this.files.get(id);
      if (!e) continue;
      this.files.delete(id);
      this.total -= e.meta.size;
      try {
        unlinkSync(e.path);
      } catch {
        // já tinha saído
      }
    }
  }
}

/** Cópias das imagens/vídeos no PC de quem entrou (para mostrar no chat). */
export class ChatMediaCache {
  private readonly ready = new Map<string, string>();
  private readonly pending = new Map<string, Promise<string>>();
  private generation = 0;

  constructor(
    private readonly dir: string,
    private readonly log: Logger,
  ) {}

  clear(): void {
    this.generation += 1;
    this.ready.clear();
    this.pending.clear();
    try {
      rmSync(this.dir, { recursive: true, force: true });
    } catch (err) {
      this.log.warn('[chat] não foi possível limpar as cópias', String(err));
    }
  }

  get(id: string): string | null {
    const p = this.ready.get(id);
    return p && existsSync(p) ? p : null;
  }

  /** Baixa do balcão do dono (uma vez por arquivo) e confere o tamanho. */
  ensure(meta: ChatFile, host: string, port: number, token: string): Promise<string> {
    const have = this.get(meta.id);
    if (have) return Promise.resolve(have);
    const running = this.pending.get(meta.id);
    if (running) return running;
    const gen = this.generation;
    mkdirSync(this.dir, { recursive: true });
    const path = join(this.dir, meta.id);
    const p = downloadChatFile({ host, port, token, id: meta.id, size: meta.size, to: path })
      .then(() => {
        if (gen !== this.generation) throw new ChatFileError('Você saiu da sala.');
        this.ready.set(meta.id, path);
        return path;
      })
      .finally(() => this.pending.delete(meta.id));
    this.pending.set(meta.id, p);
    return p;
  }
}

/** Baixa um arquivo do balcão do dono para `to` (arquivo .part trocado no fim). */
export function downloadChatFile(o: {
  host: string;
  port: number;
  token: string;
  id: string;
  size: number;
  to: string;
}): Promise<void> {
  const part = `${o.to}.part`;
  return new Promise<void>((resolve, reject) => {
    const req = request(
      {
        host: o.host,
        port: o.port,
        path: `/chat/file/${o.id}`,
        method: 'GET',
        headers: { 'X-TF-Token': o.token },
        timeout: 30_000,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(
            new ChatFileError(
              res.statusCode === 404
                ? 'Esse arquivo não está mais na sala.'
                : 'Não foi possível baixar o arquivo.',
            ),
          );
          return;
        }
        let got = 0;
        const out = createWriteStream(part);
        res.on('data', (c: Buffer) => {
          got += c.length;
          if (got > o.size) req.destroy(new ChatFileError('Arquivo diferente do anunciado.'));
        });
        res.on('error', (e) => {
          out.destroy();
          reject(e);
        });
        out.on('error', reject);
        out.on('finish', () => {
          if (got !== o.size) {
            reject(new ChatFileError('O arquivo chegou pela metade.'));
            return;
          }
          renameSync(part, o.to);
          resolve();
        });
        res.pipe(out);
      },
    );
    req.on('timeout', () =>
      req.destroy(new ChatFileError('A sala demorou demais para responder.')),
    );
    req.on('error', (e) => {
      try {
        unlinkSync(part);
      } catch {
        // nada para apagar
      }
      reject(e);
    });
    req.end();
  });
}

/** Manda um arquivo inteiro para o balcão do dono. Devolve o arquivo como a sala guardou. */
export function uploadChatFile(o: {
  host: string;
  port: number;
  token: string;
  path: string;
  name: string;
}): Promise<ChatFile> {
  const size = statSync(o.path).size;
  return new Promise<ChatFile>((resolve, reject) => {
    const req = request(
      {
        host: o.host,
        port: o.port,
        path: '/chat/upload',
        method: 'POST',
        headers: {
          'X-TF-Token': o.token,
          'X-TF-Name': encodeURIComponent(o.name),
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(size),
        },
        timeout: 30_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => {
          if (chunks.reduce((n, x) => n + x.length, 0) < 8_000) chunks.push(c);
        });
        res.on('end', () => {
          let body: unknown = null;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            // resposta estranha
          }
          if (res.statusCode === 200 && body && typeof body === 'object' && 'file' in body) {
            resolve((body as { file: ChatFile }).file);
          } else {
            const msg =
              body && typeof body === 'object' && 'message' in body
                ? String((body as { message: unknown }).message).slice(0, 300)
                : 'A sala não aceitou o arquivo.';
            reject(new ChatFileError(msg));
          }
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new ChatFileError('A sala parou de responder.')));
    req.on('error', reject);
    createReadStream(o.path).on('error', reject).pipe(req);
  });
}

/** Nome livre na pasta (foto.png → foto (1).png → foto (2).png…). */
export function freeName(dir: string, name: string): string {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length) || 'arquivo';
  let candidate = join(dir, name);
  for (let i = 1; existsSync(candidate) && i < 1000; i++) {
    candidate = join(dir, `${stem} (${i})${ext}`);
  }
  return candidate;
}

/**
 * Arquivos sendo mandados pela interface em pedaços (chat:upload-*): cada um vai para um
 * arquivo temporário até terminar.
 */
export class ChatUploads {
  private readonly open = new Map<
    string,
    { path: string; name: string; size: number; got: number }
  >();

  constructor(private readonly dir: string) {}

  reset(): void {
    this.open.clear();
    rmSync(this.dir, { recursive: true, force: true });
  }

  begin(name: string, size: number): string {
    const clean = cleanFileName(name);
    if (isBlockedFileName(clean)) {
      throw new ChatFileError(
        'Programas e scripts não podem ser mandados no chat. Compacte em ZIP para mandar.',
      );
    }
    if (size > CHAT_FILE_MAX_BYTES)
      throw new ChatFileError('Arquivo grande demais (máximo 100 MB).');
    if (this.open.size >= 12) throw new ChatFileError('Espere os outros arquivos terminarem.');
    mkdirSync(this.dir, { recursive: true });
    const id = newId();
    const path = join(this.dir, id);
    closeSync(openSync(path, 'w'));
    this.open.set(id, { path, name: clean, size, got: 0 });
    return id;
  }

  async chunk(id: string, bytes: Uint8Array): Promise<void> {
    const u = this.open.get(id);
    if (!u) throw new ChatFileError('Envio cancelado.');
    if (u.got + bytes.byteLength > u.size) {
      this.cancel(id);
      throw new ChatFileError('O arquivo veio maior que o combinado.');
    }
    await new Promise<void>((resolve, reject) => {
      const out = createWriteStream(u.path, { flags: 'a' });
      out.on('error', reject);
      out.end(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), () => resolve());
    });
    u.got += bytes.byteLength;
  }

  /** Terminou: devolve o arquivo temporário (quem chamou cuida dele). */
  finish(id: string): { path: string; name: string } {
    const u = this.open.get(id);
    if (!u) throw new ChatFileError('Envio cancelado.');
    this.open.delete(id);
    if (u.got !== u.size) {
      rmSync(u.path, { force: true });
      throw new ChatFileError('O arquivo chegou pela metade.');
    }
    return { path: u.path, name: u.name };
  }

  cancel(id: string): void {
    const u = this.open.get(id);
    if (!u) return;
    this.open.delete(id);
    rmSync(u.path, { force: true });
  }
}
