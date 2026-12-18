import { describe, expect, it, vi } from 'vitest';
import { PCM_CHUNK_BYTES, type AudioAppsState } from '@tf/protocol';
import {
  buildAppList,
  ChunkAssembler,
  friendlyLabel,
  parseSessions,
  type AudioSession,
} from './apps';
import { AppAudioEngine, AUDIO_PROBLEMS, type AppAudioDeps } from './engine';

const sess = (pid: number, exe: string, peak = 0.2, extra: Partial<AudioSession> = {}) => ({
  pid,
  exe,
  state: 'active',
  system: false,
  peak,
  ...extra,
});

describe('lista "Som do computador"', () => {
  it('esconde o próprio programa, FxSound, Voicemeeter e o som do sistema', () => {
    const { apps, pids } = buildAppList(
      [
        sess(10, 'chrome.exe'),
        sess(11, 'Trickster.exe'),
        sess(12, 'FxSound.exe'),
        sess(13, 'voicemeeter8x64.exe'),
        sess(14, 'audiodg.exe'),
        sess(0, 'idle'),
        sess(15, 'algo.exe', 0.2, { system: true }),
        sess(16, 'renderer.exe'),
      ],
      {},
      new Set([16]),
    );
    expect(apps.map((a) => a.exe)).toEqual(['chrome.exe']);
    expect(pids).toEqual([10]);
  });

  it('programa novo vai por padrão; programa de voz começa bloqueado (D-029)', () => {
    const { apps, pids } = buildAppList(
      [sess(10, 'Spotify.exe'), sess(20, 'Discord.exe'), sess(21, 'Discord.exe', 0)],
      {},
      new Set(),
    );
    const discord = apps.find((a) => a.exe === 'discord.exe');
    expect(discord).toMatchObject({ sending: false, voiceApp: true, playing: true });
    expect(apps.find((a) => a.exe === 'spotify.exe')).toMatchObject({ sending: true });
    expect(pids).toEqual([10]);
  });

  it('a memória da pessoa vale mais que o padrão e junta todos os processos do programa', () => {
    const { apps, pids } = buildAppList(
      [sess(30, 'chrome.exe'), sess(31, 'chrome.exe', 0), sess(20, 'discord.exe')],
      { 'chrome.exe': false, 'discord.exe': true },
      new Set(),
    );
    expect(apps.find((a) => a.exe === 'chrome.exe')?.sending).toBe(false);
    expect(pids).toEqual([20]);
    const again = buildAppList([sess(31, 'chrome.exe'), sess(30, 'chrome.exe')], {}, new Set());
    expect(again.pids).toEqual([30, 31]);
  });

  it('quem toca aparece primeiro; no máximo 16 processos capturados', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      sess(100 + i, `app${i}.exe`, i === 7 ? 0.5 : 0),
    );
    const { apps, pids } = buildAppList(many, {}, new Set());
    expect(apps[0]?.exe).toBe('app7.exe');
    expect(pids).toHaveLength(16);
  });

  it('lê a resposta do tf-audio e recusa lixo', () => {
    const out =
      'aviso\n{"ok":true,"sessions":[{"pid":5,"exe":"chrome.exe","path":"C:\\\\x","state":"active","system":false,"peak":0.3}]}\n';
    expect(parseSessions(out)).toEqual([sess(5, 'chrome.exe', 0.3, { path: 'C:\\x', desc: '' })]);
    expect(parseSessions('{"ok":false}')).toBeNull();
    expect(parseSessions('não é json')).toBeNull();
    expect(parseSessions('')).toBeNull();
  });

  it('esconde o tf-audio (nosso gravador); traz nome bonito, volume e caminho (0.4.6)', () => {
    const { apps, paths } = buildAppList(
      [
        sess(9, 'tf-audio.exe'),
        sess(10, 'chrome.exe', 0.4, { desc: 'Google Chrome', path: 'C:\\c\\chrome.exe' }),
        sess(11, 'chrome.exe', 0.7),
        sess(12, 'msedgewebview2.exe', 0, { desc: 'Microsoft Edge WebView2' }),
      ],
      {},
      new Set(),
    );
    expect(apps.map((a) => a.exe)).toEqual(['chrome.exe', 'msedgewebview2.exe']);
    expect(apps[0]).toMatchObject({ label: 'Google Chrome', level: 0.7, icon: '' });
    expect(apps[1]?.label).toBe('Painel embutido (WebView2)');
    expect(paths).toEqual({ 'chrome.exe': 'C:\\c\\chrome.exe' });
    expect(friendlyLabel('  ')).toBe('');
  });

  it('junta pedaços soltos em blocos de 20 ms', () => {
    const asm = new ChunkAssembler(8);
    expect(asm.push(Buffer.alloc(5))).toHaveLength(0);
    const out = asm.push(Buffer.alloc(13));
    expect(out.map((b) => b.length)).toEqual([8, 8]);
    asm.reset();
    expect(asm.push(Buffer.alloc(7))).toHaveLength(0);
  });
});

/** Motor com dependências de mentira. */
function engineWith(sessions: AudioSession[] | null, opts: Partial<AppAudioDeps> = {}) {
  const prefs: Record<string, boolean> = {};
  const states: AudioAppsState[] = [];
  const chunks: Uint8Array[] = [];
  const streams: {
    pids: number[];
    stop: ReturnType<typeof vi.fn>;
    data: (b: Buffer) => void;
    end: (r: string) => void;
  }[] = [];
  const deps: AppAudioDeps = {
    available: true,
    listSessions: vi.fn(async () => sessions),
    startStream: (pids, onData, onEnd) => {
      const s = { pids, stop: vi.fn(), data: onData, end: onEnd };
      streams.push(s);
      return { stop: s.stop };
    },
    ownPids: () => new Set([1]),
    getPrefs: () => prefs,
    setPref: (exe, send) => {
      prefs[exe] = send;
    },
    onState: (s) => states.push(s),
    onPcm: (c) => chunks.push(c),
    log: { info: vi.fn(), warn: vi.fn() },
    pollMs: 60_000,
    ...opts,
  };
  return { engine: new AppAudioEngine(deps), deps, prefs, states, chunks, streams };
}

describe('motor do som do computador', () => {
  it('só captura enquanto transmite, com o som ligado', async () => {
    const t = engineWith([sess(10, 'chrome.exe'), sess(20, 'discord.exe')]);
    expect(t.streams).toHaveLength(0);
    t.engine.setSharing(true);
    await t.engine.poll();
    expect(t.streams).toHaveLength(1);
    expect(t.streams[0]?.pids).toEqual([10]);
    expect(t.engine.state()).toMatchObject({ active: true, enabled: true });
    t.engine.setEnabled(false);
    expect(t.streams[0]?.stop).toHaveBeenCalled();
    expect(t.engine.state().active).toBe(false);
    t.engine.setEnabled(true);
    await t.engine.poll();
    expect(t.streams).toHaveLength(2);
    t.engine.setSharing(false);
    expect(t.streams[1]?.stop).toHaveBeenCalled();
    expect(t.engine.state().apps).toEqual([]);
  });

  it('mesa de som aberta: lista os programas sem capturar nada (0.4.6)', async () => {
    const t = engineWith([sess(10, 'chrome.exe')]);
    t.engine.setPreview(true);
    await t.engine.poll();
    expect(t.streams).toHaveLength(0);
    expect(t.engine.state()).toMatchObject({ active: false });
    expect(t.engine.state().apps.map((a) => a.exe)).toEqual(['chrome.exe']);
    await t.engine.setApp('chrome.exe', false);
    expect(t.streams).toHaveLength(0);
    expect(t.prefs['chrome.exe']).toBe(false);
    t.engine.setPreview(false);
    expect(t.engine.state().apps).toEqual([]);
  });

  it('busca o ícone de cada programa uma vez só', async () => {
    const getIcon = vi.fn(async () => 'data:image/png;base64,AAAA');
    const t = engineWith([sess(10, 'chrome.exe', 0.2, { path: 'C:\\chrome.exe' })], { getIcon });
    t.engine.setPreview(true);
    await t.engine.poll();
    await new Promise((r) => setTimeout(r, 0));
    await t.engine.poll();
    expect(getIcon).toHaveBeenCalledTimes(1);
    expect(t.engine.state().apps[0]?.icon).toBe('data:image/png;base64,AAAA');
  });

  it('marcar um programa refaz a captura e fica lembrado', async () => {
    const t = engineWith([sess(10, 'chrome.exe'), sess(20, 'discord.exe')]);
    t.engine.setSharing(true);
    await t.engine.poll();
    await t.engine.setApp('discord.exe', true);
    expect(t.prefs['discord.exe']).toBe(true);
    expect(t.streams.at(-1)?.pids).toEqual([10, 20]);
    expect(t.streams[0]?.stop).toHaveBeenCalled();
    // Mesma lista na próxima conferência: não reinicia à toa.
    const n = t.streams.length;
    await t.engine.poll();
    expect(t.streams).toHaveLength(n);
  });

  it('nada marcado = nada capturado', async () => {
    const t = engineWith([sess(20, 'discord.exe')]);
    t.engine.setSharing(true);
    await t.engine.poll();
    expect(t.streams).toHaveLength(0);
    expect(t.engine.state().apps).toHaveLength(1);
  });

  it('entrega o som em blocos de 20 ms', async () => {
    const t = engineWith([sess(10, 'chrome.exe')]);
    t.engine.setSharing(true);
    await t.engine.poll();
    t.streams[0]?.data(Buffer.alloc(1_920));
    expect(t.chunks).toHaveLength(0);
    t.streams[0]?.data(Buffer.alloc(1_920 * 3));
    expect(t.chunks.map((c) => c.byteLength)).toEqual([PCM_CHUNK_BYTES, PCM_CHUNK_BYTES]);
  });

  it('captura que cai três vezes desiste e explica', async () => {
    const t = engineWith([sess(10, 'chrome.exe')]);
    t.engine.setSharing(true);
    for (let i = 0; i < 3; i++) {
      await t.engine.poll();
      t.streams.at(-1)?.end('saiu (1)');
    }
    expect(t.engine.state()).toMatchObject({ active: false, problem: AUDIO_PROBLEMS.capture });
    // Nova transmissão: tenta de novo.
    t.engine.setSharing(false);
    t.engine.setSharing(true);
    await t.engine.poll();
    expect(t.engine.state().active).toBe(true);
  });

  it('computador sem suporte: avisa e nunca tenta capturar', async () => {
    const t = engineWith([sess(10, 'chrome.exe')], { available: false });
    t.engine.setSharing(true);
    await t.engine.poll();
    expect(t.streams).toHaveLength(0);
    expect(t.engine.state()).toMatchObject({
      available: false,
      problem: AUDIO_PROBLEMS.unavailable,
    });
  });

  it('Windows não respondeu a lista: avisa sem derrubar', async () => {
    const t = engineWith(null);
    t.engine.setSharing(true);
    await t.engine.poll();
    expect(t.engine.state().problem).toBe(AUDIO_PROBLEMS.sessions);
    expect(t.streams).toHaveLength(0);
  });
});
