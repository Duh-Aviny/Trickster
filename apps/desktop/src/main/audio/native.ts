import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseSessions, type AudioSession } from './apps';
import type { StreamHandle } from './engine';

/**
 * Ponte com o componente nativo tf-audio.exe (Windows) — e um "som de mentira" para os
 * testes em computadores sem Windows (só no modo de desenvolvimento).
 */

export function tfAudioPath(isPackaged: boolean, resourcesPath: string, appPath: string): string {
  return isPackaged
    ? join(resourcesPath, 'tf-audio.exe')
    : join(appPath, '..', '..', 'native', 'tf-audio', 'dist', 'tf-audio.exe');
}

export interface SoundSource {
  available: boolean;
  listSessions(): Promise<AudioSession[] | null>;
  startStream(
    pids: number[],
    onData: (data: Buffer) => void,
    onEnd: (reason: string) => void,
  ): StreamHandle;
}

type Log = { info(m: string, e?: unknown): void; warn(m: string, e?: unknown): void };

export function nativeSoundSource(exe: string, log: Log): SoundSource {
  const available = process.platform === 'win32' && existsSync(exe);
  return {
    available,
    listSessions: () =>
      new Promise((resolve) => {
        execFile(
          exe,
          ['sessions'],
          { timeout: 5_000, windowsHide: true, maxBuffer: 1024 * 1024 },
          (err, stdout) => {
            if (err) log.warn('[som] não foi possível listar os programas', err.message);
            resolve(parseSessions(stdout ?? ''));
          },
        );
      }),
    startStream: (pids, onData, onEnd) => {
      const child = spawn(exe, ['stream', '--pids', pids.join(',')], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let ended = false;
      const end = (reason: string) => {
        if (ended) return;
        ended = true;
        onEnd(reason);
      };
      child.stdout.on('data', (d: Buffer) => onData(d));
      let errLine = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d: string) => {
        errLine += d;
        let nl: number;
        while ((nl = errLine.indexOf('\n')) >= 0) {
          const line = errLine.slice(0, nl).trim().slice(0, 500);
          errLine = errLine.slice(nl + 1);
          if (line) log.info('[som] tf-audio', line);
        }
        if (errLine.length > 4_000) errLine = '';
      });
      child.on('error', (err) => end(`erro: ${err.message}`));
      child.on('exit', (code) => end(`saiu (${String(code)})`));
      let stopped = false;
      return {
        stop: () => {
          if (stopped) return;
          stopped = true;
          ended = true; // parada pedida: não conta como falha
          child.stdin.end('quit\n');
          setTimeout(() => {
            if (child.exitCode === null) child.kill();
          }, 1_000).unref();
        },
      };
    },
  };
}

/**
 * Som de mentira (só desenvolvimento/testes, nunca no programa instalado): dois "programas",
 * um de música que toca um tom de 440 Hz e um de voz.
 */
export function fakeSoundSource(): SoundSource {
  return {
    available: true,
    listSessions: () =>
      Promise.resolve([
        { pid: 4242, exe: 'musica.exe', state: 'active', system: false, peak: 0.3 },
        { pid: 4343, exe: 'Discord.exe', state: 'active', system: false, peak: 0.2 },
      ]),
    startStream: (_pids, onData) => {
      const frames = 960; // 20 ms a 48 kHz
      let phase = 0;
      const timer = setInterval(() => {
        const buf = Buffer.alloc(frames * 4);
        for (let i = 0; i < frames; i++) {
          const v = Math.round(Math.sin(phase) * 8_000);
          phase += (2 * Math.PI * 440) / 48_000;
          buf.writeInt16LE(v, i * 4);
          buf.writeInt16LE(v, i * 4 + 2);
        }
        onData(buf);
      }, 20);
      return { stop: () => clearInterval(timer) };
    },
  };
}
