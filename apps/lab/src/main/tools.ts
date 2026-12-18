import { execFile } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import {
  DISCOVERY_MULTICAST_GROUP,
  DISCOVERY_PORT,
  MAX_ANNOUNCE_BYTES,
  PROTOCOL_VERSION,
  ROOM_SERVER_PORT,
} from '@tf/protocol';

/**
 * Caixa de ferramentas do Laboratório (Etapa LAB-FERRAMENTAS, D-133).
 * Só diagnóstico, só no Laboratório — nada disso existe no Trickster (D-131).
 */

/** Pasta de dados do Trickster (perfil principal). */
export function tfDataDir(appData: string): string {
  return join(appData, 'Trickster');
}

/**
 * Nomes fixos (D-135): cada clique substitui o anterior — a pasta não enche e o equipe sempre
 * sabe qual arquivo ler. A data fica dentro do resumo.
 */
export const LOG_COPY_NAME = 'registro-trickster.log';
export const SUMMARY_NAME = 'resumo.txt';

/** Última versão do Trickster que aparece no registro ("Trickster 0.4.5 iniciado"). */
export function lastVersionInLog(text: string): string | null {
  const all = [...text.matchAll(/Trickster (\d+\.\d+\.\d+) iniciado/g)];
  return all.at(-1)?.[1] ?? null;
}

export interface LogCopyResult {
  ok: boolean;
  logFile: string | null;
  summaryFile: string;
  bytes: number;
  version: string | null;
  error?: string;
}

/**
 * 📋 Copia o registro do Trickster para a pasta do laboratório e escreve um resumo do PC
 * ao lado (versões, Radmin, microfones, ajustes de som). Nunca apaga nem muda o original.
 */
export function copyTfLog(
  appData: string,
  labDir: string,
  summaryLines: string[],
  now = new Date(),
): LogCopyResult {
  const dataDir = tfDataDir(appData);
  const src = join(dataDir, 'logs', 'trickster.log');
  const summaryFile = SUMMARY_NAME;
  let logFile: string | null = null;
  let bytes = 0;
  let version: string | null = null;
  let error: string | undefined;
  if (existsSync(src)) {
    logFile = LOG_COPY_NAME;
    copyFileSync(src, join(labDir, logFile));
    bytes = statSync(src).size;
    version = lastVersionInLog(readFileSync(src, 'utf8'));
  } else {
    error = 'O Trickster ainda não tem registro neste PC (nunca foi aberto?).';
  }
  let audio = '(sem configurações)';
  try {
    const settings = JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8')) as {
      audio?: Record<string, unknown>;
    };
    const a = { ...(settings.audio ?? {}) };
    const apps = a['appAudio'];
    if (apps && typeof apps === 'object')
      a['appAudio'] = Object.keys(apps).length + ' programas lembrados';
    audio = JSON.stringify(a);
  } catch {
    // sem configurações ainda
  }
  const text = [
    'TRICKSTER — RESUMO PARA SUPORTE',
    `Gerado em: ${now.toISOString()}`,
    `Versão do Trickster no registro: ${version ?? 'desconhecida'}`,
    `Registro copiado: ${logFile ?? 'não'}${error ? ` (${error})` : ''}`,
    `Ajustes de som: ${audio}`,
    ...summaryLines,
    '',
  ].join('\r\n');
  writeFileSync(join(labDir, summaryFile), text, 'utf8');
  return { ok: !error, logFile, summaryFile, bytes, version, ...(error ? { error } : {}) };
}

// ── 👻 Fantasmas ─────────────────────────────────────────────────────────────

export const TF_EXE = 'Trickster.exe';

export interface TfProcess {
  pid: number;
  memoryKb: number;
}

/** Lê a saída do `tasklist /FO CSV /NH` (uma linha por processo). */
export function parseTasklistCsv(out: string): TfProcess[] {
  const procs: TfProcess[] = [];
  for (const line of out.split(/\r?\n/)) {
    const cols = [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? '');
    if (cols.length < 5 || cols[0]?.toLowerCase() !== TF_EXE.toLowerCase()) continue;
    const pid = Number(cols[1]);
    const memoryKb = Number((cols[4] ?? '').replace(/[^\d]/g, '')) || 0;
    if (pid > 0) procs.push({ pid, memoryKb });
  }
  return procs;
}

function run(
  cmd: string,
  args: string[],
  timeoutMs = 10_000,
): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) =>
      resolve({ ok: !err, out: String(stdout ?? '') }),
    );
  });
}

export async function listTfProcesses(): Promise<
  { ok: true; processes: TfProcess[] } | { ok: false; error: string }
> {
  if (process.platform !== 'win32') return { ok: false, error: 'Disponível só no Windows' };
  const r = await run('tasklist', ['/FI', `IMAGENAME eq ${TF_EXE}`, '/FO', 'CSV', '/NH']);
  if (!r.ok) return { ok: false, error: 'Não foi possível listar os programas abertos.' };
  return { ok: true, processes: parseTasklistCsv(r.out) };
}

/** Encerra todos os Trickster (só esse programa — nunca outro). */
export async function killTf(): Promise<{ ok: boolean; error?: string }> {
  if (process.platform !== 'win32') return { ok: false, error: 'Disponível só no Windows' };
  await run('taskkill', ['/IM', TF_EXE, '/F']);
  await new Promise((r) => setTimeout(r, 800));
  const left = await listTfProcesses();
  if (!left.ok) return { ok: false, error: left.error };
  return left.processes.length === 0
    ? { ok: true }
    : { ok: false, error: `${left.processes.length} ainda aberto(s).` };
}

// ── 🌐 Rede ──────────────────────────────────────────────────────────────────

export interface HeardRoom {
  name: string;
  owner: string;
  /** Endereço de quem anunciou (o PC do dono). */
  host: string;
  port: number;
  count: number;
  max: number;
  protocolVersion: number;
  /** Mesma versão de protocolo deste Laboratório (= consegue entrar). */
  compatible: boolean;
}

/**
 * Lê um anúncio de sala sem exigir a mesma versão (para diagnóstico: mostra também salas de
 * versões diferentes, marcadas como incompatíveis). Nunca lança exceção.
 */
export function readAnyAnnounce(buf: Uint8Array, from: string): HeardRoom | null {
  if (buf.byteLength > MAX_ANNOUNCE_BYTES) return null;
  try {
    const d = JSON.parse(new TextDecoder().decode(buf)) as Record<string, unknown>;
    if (d['t'] !== 'tf-room' || d['closing'] === true) return null;
    const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 60) : '?');
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const v = num(d['v']);
    return {
      name: str(d['name']),
      owner: str(d['owner']),
      host: from,
      port: num(d['port']),
      count: num(d['count']),
      max: num(d['max']),
      protocolVersion: v,
      compatible: v === PROTOCOL_VERSION,
    };
  } catch {
    return null;
  }
}

/**
 * Escuta os anúncios de salas por alguns segundos (como o Trickster faz), sem atrapalhar
 * o Trickster aberto ao mesmo tempo (porta compartilhada).
 */
export function listenAnnounces(radminIp: string | null, seconds: number): Promise<HeardRoom[]> {
  return new Promise((resolve) => {
    const rooms = new Map<string, HeardRoom>();
    const sock = createSocket({ type: 'udp4', reuseAddr: true });
    const finish = () => {
      try {
        sock.close();
      } catch {
        // já fechado
      }
      resolve([...rooms.values()]);
    };
    sock.on('error', finish);
    sock.on('message', (msg, rinfo) => {
      const room = readAnyAnnounce(msg, rinfo.address);
      if (room) rooms.set(`${room.host}:${room.port}`, room);
    });
    sock.bind(DISCOVERY_PORT, () => {
      try {
        if (radminIp) sock.addMembership(DISCOVERY_MULTICAST_GROUP, radminIp);
      } catch {
        // sem multicast: o broadcast ainda chega
      }
      setTimeout(finish, seconds * 1000);
    });
  });
}

/** A porta da sala (47800) está livre neste endereço? Ocupada = já tem uma sala aberta aqui. */
export function roomPortFree(host: string, port = ROOM_SERVER_PORT): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, host, () => srv.close(() => resolve(true)));
  });
}
