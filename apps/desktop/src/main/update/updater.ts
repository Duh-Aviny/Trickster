import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { UpdateState } from '@tf/protocol';
import type { Logger } from '../logger';
import {
  compareVersions,
  parseAndVerifySig,
  UPDATE_MAX_BYTES,
  UPDATE_SIG_MAX_BYTES,
} from './signature';

const repo = 'Duh-Aviny/Trickster';
const latest = 'https://api.github.com/repos/' + repo + '/releases/latest';
const releaseSchema = z.object({
  tag_name: z.string().regex(/^v\d{1,4}\.\d{1,4}\.\d{1,4}$/),
  draft: z.literal(false),
  prerelease: z.literal(false),
  assets: z.array(z.object({ name: z.string(), size: z.number().int().positive() })),
});
type Offer = NonNullable<UpdateState['available']>;
type RequestFn = (url: string, opts: RequestInit) => Promise<Response>;
export interface UpdaterOptions {
  currentVersion: string;
  dir: string;
  log: Logger;
  request?: RequestFn;
  offline?: boolean;
  onState: (s: UpdateState) => void;
  /** Fecha o programa (depois de lançar o instalador). */
  quit: () => void;
  /** Mostrar as novidades desta versão ao abrir? (decidido no início). */
  showNotes: boolean;
  /** Testes: não roda o instalador nem fecha. */
  dryRun?: boolean;
  publicKeyPem?: string;
  platform?: NodeJS.Platform;
}

// Nunca seguimos URLs fornecidas pelos participantes da sala ou pelo JSON da versão.
async function receive(
  res: Response,
  limit: number,
  write: (b: Buffer, total: number) => Promise<void>,
) {
  if (!res.ok || !res.body || Number(res.headers.get('content-length')) > limit)
    throw new Error('Resposta inválida do GitHub.');
  const reader = res.body.getReader();
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) throw new Error('Arquivo maior que o permitido.');
      await write(Buffer.from(value), total);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return total;
}
async function textOf(res: Response, limit: number) {
  const parts: Buffer[] = [];
  await receive(res, limit, async (b) => {
    parts.push(b);
  });
  return Buffer.concat(parts).toString('utf8');
}
export class Updater {
  private phase: UpdateState['phase'] = 'idle';
  private available: Offer | null = null;
  private error: string | null = null;
  private notes: string | null;
  private progress = 0;
  constructor(private readonly o: UpdaterOptions) {
    mkdirSync(o.dir, { recursive: true });
    this.notes = o.showNotes ? o.currentVersion : null;
    for (const f of readdirSync(o.dir)) {
      if (/^Trickster-[a-f0-9-]{36}\.exe(\.part)?$/.test(f)) {
        try {
          rmSync(join(o.dir, f), { force: true });
        } catch {
          /* Instalador em uso. */
        }
      }
    }
  }
  state(): UpdateState {
    return {
      current: this.o.currentVersion,
      available: this.available,
      phase: this.phase,
      error: this.error,
      progress: this.progress,
      notes: this.notes,
    };
  }
  notesSeen() {
    this.notes = null;
    this.emit();
    return this.state();
  }
  private async request(url: string, ms: number) {
    const send = this.o.request ?? fetch;
    const signal = AbortSignal.timeout(ms);
    for (let i = 0; i < 4; i++) {
      const target = new URL(url);
      if (
        target.protocol !== 'https:' ||
        target.port ||
        target.username ||
        target.password ||
        ![
          'api.github.com',
          'github.com',
          'release-assets.githubusercontent.com',
          'objects.githubusercontent.com',
        ].includes(target.hostname)
      )
        throw new Error('Endereço de atualização recusado.');
      const res = await send(url, {
        signal,
        redirect: 'manual',
        headers: { 'User-Agent': 'Trickster-Updater' },
      });
      if (![301, 302, 303, 307, 308].includes(res.status)) return res;
      await res.body?.cancel();
      const location = res.headers.get('location');
      if (!location) break;
      url = new URL(location, url).href;
    }
    throw new Error('Redirecionamento inválido.');
  }
  async check(): Promise<UpdateState> {
    if (this.o.offline || !['idle', 'error'].includes(this.phase)) return this.state();
    this.phase = 'checking';
    this.error = null;
    this.available = null;
    this.progress = 0;
    this.emit();
    try {
      const res = await this.request(latest, 15000);
      if (res.status !== 404) {
        const rel = releaseSchema.parse(JSON.parse(await textOf(res, 1024 * 1024)));
        const version = rel.tag_name.slice(1);
        if (compareVersions(version, this.o.currentVersion) > 0) {
          const name = 'Trickster-Instalador-' + version + '.exe';
          const file = rel.assets.find((a) => a.name === name);
          const sig = rel.assets.find((a) => a.name === name + '.sig');
          if (!file || file.size > UPDATE_MAX_BYTES || !sig || sig.size > UPDATE_SIG_MAX_BYTES)
            throw new Error('Versão incompleta.');
          this.available = { version, size: file.size, from: 'GitHub' };
        }
      } else await res.body?.cancel();
      this.phase = 'idle';
      this.emit();
    } catch {
      this.fail('Não foi possível consultar uma versão válida no GitHub. Tente mais tarde.');
    }
    return this.state();
  }
  start(): UpdateState {
    if (this.available && ['idle', 'error'].includes(this.phase)) void this.run(this.available);
    return this.state();
  }
  private async run(src: Offer) {
    this.error = null;
    this.progress = 0;
    this.phase = 'downloading';
    this.emit();
    const url =
      'https://github.com/' +
      repo +
      '/releases/download/v' +
      src.version +
      '/Trickster-Instalador-' +
      src.version +
      '.exe';
    const exe = join(this.o.dir, 'Trickster-' + randomUUID() + '.exe');
    const part = exe + '.part';
    try {
      const sig = parseAndVerifySig(
        await textOf(await this.request(url + '.sig', 15000), UPDATE_SIG_MAX_BYTES),
        this.o.publicKeyPem,
      );
      if (sig.version !== src.version || sig.size !== src.size)
        throw new Error('Carimbo de outra versão.');
      const hash = createHash('sha256');
      const file = await open(part, 'wx', 0o600);
      let count = 0;
      try {
        count = await receive(await this.request(url, 600000), sig.size, async (chunk, total) => {
          await file.writeFile(chunk);
          hash.update(chunk);
          if (total / sig.size - this.progress >= 0.01) {
            this.progress = total / sig.size;
            this.emit();
          }
        });
      } finally {
        await file.close();
      }
      this.phase = 'verifying';
      this.progress = 1;
      this.emit();
      if (count !== sig.size || hash.digest('hex') !== sig.sha256)
        throw new Error('Arquivo incompleto ou alterado.');
      renameSync(part, exe);
      this.phase = 'installing';
      this.emit();
      this.install(exe, src.version);
    } catch {
      try {
        rmSync(part, { force: true });
      } catch {
        /* Limpeza na próxima abertura. */
      }
      this.fail('Falha no download ou na verificação da assinatura. A atualização foi cancelada.');
    }
  }
  private install(exe: string, version: string): void {
    const platform = this.o.platform ?? process.platform;
    if (this.o.dryRun) {
      this.o.log.info('[atualização] (teste) instalaria agora', { exe, versao: version });
      return;
    }
    if (platform !== 'win32') {
      this.fail('A atualização automática só funciona no Windows.');
      return;
    }
    this.o.log.info('[atualização] abrindo o instalador e fechando o app', { versao: version });
    const child = spawn(exe, ['/S', '/atualizar'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', (err) => this.fail(`Não deu para abrir o instalador: ${err.message}`));
    child.unref();
    // Dá um instante para o instalador começar e fecha (ele também fecha o app se preciso).
    child.once('spawn', () => setTimeout(() => this.o.quit(), 800));
  }

  private fail(message: string): void {
    this.phase = 'error';
    this.error = message;
    this.emit();
  }

  private emit(): void {
    this.o.onState(this.state());
  }
}

/**
 * Mostrar "Novidades" ao abrir? Sim quando a versão é mais nova que a última vista, ou quando
 * o app foi aberto pelo instalador do botão (--atualizado). Primeira instalação (sem nome
 * escolhido ainda) não mostra. Grava a versão atual como vista.
 */
export function decideNotes(
  file: string,
  current: string,
  opts: { updatedFlag: boolean; existingUser: boolean },
): boolean {
  let seen: string | null;
  try {
    const v = (JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown }).version;
    seen = typeof v === 'string' ? v : null;
  } catch {
    seen = null;
  }
  const show =
    opts.updatedFlag || (seen !== null ? compareVersions(current, seen) > 0 : opts.existingUser);
  try {
    writeFileSync(file, JSON.stringify({ version: current }));
  } catch {
    // sem memória desta vez
  }
  return show;
}
