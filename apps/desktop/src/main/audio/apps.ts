import { MAX_AUDIO_APPS, type AudioApp } from '@tf/protocol';

/**
 * Regras da lista "Som do computador" (estilo OBS) — funções puras, testáveis sem Windows.
 */

/** Uma sessão de som do Windows, como o tf-audio lista ("sessions"). */
export interface AudioSession {
  pid: number;
  exe: string;
  state: string;
  system: boolean;
  peak: number;
  /** Caminho completo do programa (para o ícone); vazio se o Windows não disse. */
  path?: string;
  /** Nome bonito das propriedades do programa ("Google Chrome"); vazio se não houver. */
  desc?: string;
}

/**
 * Nunca aparecem nem são capturados:
 * - o próprio Trickster (senão a voz e o som dos amigos voltariam para eles = eco);
 * - FxSound e Voicemeeter, que repassam o som de TODOS os programas (D-066);
 * - o motor de som do Windows.
 */
const HIDDEN_EXES = new Set([
  'trickster.exe',
  // o nosso próprio "gravador de som" (aparecia na lista na 0.4.5)
  'tf-audio.exe',
  'trickster laboratorio.exe',
  'fxsound.exe',
  'audiodg.exe',
]);

function isHidden(exe: string): boolean {
  return HIDDEN_EXES.has(exe) || exe.startsWith('voicemeeter');
}

/** Programas de voz: começam bloqueados (D-029) para a conversa deles não ir junto. */
const VOICE_EXES = new Set([
  'discord.exe',
  'discordptb.exe',
  'discordcanary.exe',
  'ts3client_win64.exe',
  'ts3client_win32.exe',
  'teamspeak.exe',
  'skype.exe',
  'zoom.exe',
  'ms-teams.exe',
  'teams.exe',
  'slack.exe',
  'whatsapp.exe',
  'telegram.exe',
  'mumble.exe',
]);

export function isVoiceApp(exe: string): boolean {
  return VOICE_EXES.has(exe);
}

/** Toca algo agora (o medidor do Windows passou do chiado). */
const PLAYING_PEAK = 0.001;

/** Máximo de programas capturados ao mesmo tempo (limite do tf-audio). */
export const MAX_CAPTURED_PIDS = 16;

export interface AppListResult {
  apps: AudioApp[];
  /** Caminho do programa por exe (para buscar o ícone). */
  paths: Record<string, string>;
  /** Processos a capturar (dos programas marcados), em ordem estável. */
  pids: number[];
}

/**
 * Monta a lista a partir das sessões do Windows e da memória da pessoa.
 * Programa novo: manda por padrão, exceto programas de voz (D-029).
 */
export function buildAppList(
  sessions: AudioSession[],
  prefs: Record<string, boolean>,
  ownPids: ReadonlySet<number>,
): AppListResult {
  const byExe = new Map<
    string,
    { pids: Set<number>; playing: boolean; peak: number; desc: string; path: string }
  >();
  for (const s of sessions) {
    const exe = s.exe.trim().toLowerCase();
    if (!exe || s.pid <= 0 || s.system || s.state === 'expired') continue;
    if (ownPids.has(s.pid) || isHidden(exe)) continue;
    const entry = byExe.get(exe) ?? {
      pids: new Set<number>(),
      playing: false,
      peak: 0,
      desc: '',
      path: '',
    };
    entry.pids.add(s.pid);
    if (s.peak > PLAYING_PEAK) entry.playing = true;
    entry.peak = Math.max(entry.peak, Math.min(1, Math.max(0, s.peak)));
    if (!entry.desc && s.desc) entry.desc = s.desc.trim();
    if (!entry.path && s.path) entry.path = s.path;
    byExe.set(exe, entry);
  }
  const apps: AudioApp[] = [];
  const paths: Record<string, string> = {};
  const pids: number[] = [];
  const sorted = [...byExe.entries()].sort(
    ([a, ea], [b, eb]) => Number(eb.playing) - Number(ea.playing) || a.localeCompare(b),
  );
  for (const [exe, entry] of sorted.slice(0, MAX_AUDIO_APPS)) {
    const voiceApp = isVoiceApp(exe);
    const sending = prefs[exe] ?? !voiceApp;
    apps.push({
      exe,
      name: exe.replace(/\.exe$/, ''),
      sending,
      playing: entry.playing,
      voiceApp,
      label: friendlyLabel(entry.desc),
      level: Math.round(entry.peak * 1000) / 1000,
      icon: '',
    });
    if (entry.path) paths[exe] = entry.path;
    if (sending) for (const pid of [...entry.pids].sort((a, b) => a - b)) pids.push(pid);
  }
  return { apps, paths, pids: pids.slice(0, MAX_CAPTURED_PIDS) };
}

/**
 * Limpa o nome das propriedades do programa. Alguns trazem nomes técnicos que não ajudam
 * ("Microsoft Edge WebView2" é um painel embutido usado por vários programas).
 */
export function friendlyLabel(desc: string): string {
  const d = desc.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!d) return '';
  if (/webview2/i.test(d)) return 'Painel embutido (WebView2)';
  return d;
}

/** Lê a resposta JSON do "tf-audio sessions". */
export function parseSessions(stdout: string): AudioSession[] | null {
  const line = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
  if (!line) return null;
  try {
    const data = JSON.parse(line) as { ok?: boolean; sessions?: unknown };
    if (data.ok !== true || !Array.isArray(data.sessions)) return null;
    const out: AudioSession[] = [];
    for (const raw of data.sessions as Record<string, unknown>[]) {
      if (typeof raw !== 'object' || raw === null) continue;
      out.push({
        pid: Number(raw['pid']) || 0,
        exe: typeof raw['exe'] === 'string' ? raw['exe'].slice(0, 120) : '',
        state: typeof raw['state'] === 'string' ? raw['state'] : 'inactive',
        system: raw['system'] === true,
        peak: Number(raw['peak']) || 0,
        path: typeof raw['path'] === 'string' ? raw['path'].slice(0, 400) : '',
        desc: typeof raw['desc'] === 'string' ? raw['desc'].slice(0, 120) : '',
      });
    }
    return out;
  } catch {
    return null;
  }
}

/** Junta pedaços soltos da saída do tf-audio em blocos de tamanho fixo. */
export class ChunkAssembler {
  private pending: Buffer = Buffer.alloc(0);

  constructor(private readonly chunkBytes: number) {}

  push(data: Buffer): Buffer[] {
    this.pending = this.pending.length ? Buffer.concat([this.pending, data]) : data;
    const out: Buffer[] = [];
    while (this.pending.length >= this.chunkBytes) {
      out.push(Buffer.from(this.pending.subarray(0, this.chunkBytes)));
      this.pending = this.pending.subarray(this.chunkBytes);
    }
    return out;
  }

  reset(): void {
    this.pending = Buffer.alloc(0);
  }
}
