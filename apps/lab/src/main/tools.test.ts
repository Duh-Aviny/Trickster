import { createSocket } from 'node:dgram';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, encodeAnnounce } from '@tf/protocol';
import {
  copyTfLog,
  lastVersionInLog,
  listenAnnounces,
  parseTasklistCsv,
  readAnyAnnounce,
  roomPortFree,
  LOG_COPY_NAME,
  SUMMARY_NAME,
} from './tools';

describe('📋 mandar o registro', () => {
  it('nomes fixos: cada clique substitui o anterior (a pasta não enche)', () => {
    expect(LOG_COPY_NAME).toBe('registro-trickster.log');
    expect(SUMMARY_NAME).toBe('resumo.txt');
  });

  it('acha a última versão do Trickster no registro', () => {
    const log = 'x Trickster 0.4.0 iniciado\ny\nz Trickster 0.4.5 iniciado | {}\n';
    expect(lastVersionInLog(log)).toBe('0.4.5');
    expect(lastVersionInLog('nada')).toBeNull();
  });

  it('copia o registro e escreve o resumo (sem mexer no original)', () => {
    const appData = mkdtempSync(join(tmpdir(), 'tf-app-'));
    const lab = mkdtempSync(join(tmpdir(), 'tf-lab-'));
    mkdirSync(join(appData, 'Trickster', 'logs'), { recursive: true });
    const src = join(appData, 'Trickster', 'logs', 'trickster.log');
    writeFileSync(src, 'a Trickster 0.4.5 iniciado\n');
    writeFileSync(
      join(appData, 'Trickster', 'settings.json'),
      JSON.stringify({
        displayName: 'A',
        audio: { micSensitivity: -50, appAudio: { 'a.exe': true } },
      }),
    );
    const now = new Date(2026, 10, 16, 3, 10);
    const r = copyTfLog(appData, lab, ['Radmin: 26.1.2.3'], now);
    expect(r).toMatchObject({
      ok: true,
      logFile: 'registro-trickster.log',
      summaryFile: 'resumo.txt',
      version: '0.4.5',
    });
    expect(readFileSync(join(lab, r.logFile!), 'utf8')).toBe(readFileSync(src, 'utf8'));
    const summary = readFileSync(join(lab, r.summaryFile), 'utf8');
    expect(summary).toContain('Radmin: 26.1.2.3');
    expect(summary).toContain('"micSensitivity":-50');
    expect(summary).toContain('1 programas lembrados'); // a lista de programas não vai inteira
    // Segundo clique: substitui (continua um par só, com o conteúdo novo).
    writeFileSync(src, 'a Trickster 0.4.6 iniciado\n');
    const again = copyTfLog(appData, lab, [], new Date(2026, 10, 16, 3, 20));
    expect(again.version).toBe('0.4.6');
    expect(readdirSync(lab).sort()).toEqual(['registro-trickster.log', 'resumo.txt']);
  });

  it('sem registro ainda: avisa, mas salva o resumo', () => {
    const lab = mkdtempSync(join(tmpdir(), 'tf-lab-'));
    const r = copyTfLog(mkdtempSync(join(tmpdir(), 'tf-app-')), lab, []);
    expect(r.ok).toBe(false);
    expect(r.logFile).toBeNull();
    expect(readFileSync(join(lab, r.summaryFile), 'utf8')).toContain('RESUMO');
  });
});

describe('👻 fantasmas', () => {
  it('lê a lista do Windows e só conta o Trickster', () => {
    const out = [
      '"Trickster.exe","1234","Console","1","85.432 K"',
      '"Trickster.exe","5678","Console","1","3.100 K"',
      'INFORMAÇÕES: Não há tarefas em execução que correspondam aos critérios.',
      '"chrome.exe","9","Console","1","1 K"',
    ].join('\r\n');
    expect(parseTasklistCsv(out)).toEqual([
      { pid: 1234, memoryKb: 85432 },
      { pid: 5678, memoryKb: 3100 },
    ]);
    expect(parseTasklistCsv('')).toEqual([]);
  });
});

describe('🌐 rede', () => {
  it('lê anúncios inclusive de versões diferentes (marcando como incompatível)', () => {
    const same = encodeAnnounce({
      id: 'abcdef01',
      name: 'Sala do Beto',
      owner: 'Beto',
      count: 1,
      max: 5,
      port: 47800,
    });
    expect(readAnyAnnounce(same, '26.0.0.12')).toEqual({
      name: 'Sala do Beto',
      owner: 'Beto',
      host: '26.0.0.12',
      port: 47800,
      count: 1,
      max: 5,
      protocolVersion: PROTOCOL_VERSION,
      compatible: true,
    });
    const old = new TextEncoder().encode(
      JSON.stringify({
        t: 'tf-room',
        v: 2,
        id: 'abcdef01',
        name: 'Velha',
        owner: 'X',
        count: 1,
        max: 5,
        port: 1,
      }),
    );
    expect(readAnyAnnounce(old, '1.2.3.4')?.compatible).toBe(false);
    expect(readAnyAnnounce(new TextEncoder().encode('lixo'), 'x')).toBeNull();
    const closing = new TextEncoder().encode(JSON.stringify({ t: 'tf-room', v: 3, closing: true }));
    expect(readAnyAnnounce(closing, 'x')).toBeNull();
  });

  it('escuta anúncios de verdade por alguns segundos', async () => {
    const heard = listenAnnounces(null, 1);
    await new Promise((r) => setTimeout(r, 150));
    const s = createSocket('udp4');
    const msg = encodeAnnounce({
      id: 'abcdef02',
      name: 'Teste',
      owner: 'Lab',
      count: 2,
      max: 5,
      port: 47800,
    });
    await new Promise<void>((r) => s.send(msg, 47801, '127.0.0.1', () => r()));
    s.close();
    const rooms = await heard;
    expect(rooms.map((x) => [x.name, x.count, x.host])).toEqual([['Teste', 2, '127.0.0.1']]);
  });

  it('porta da sala livre × ocupada', async () => {
    const srv = createServer();
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as { port: number }).port;
    expect(await roomPortFree('127.0.0.1', port)).toBe(false);
    await new Promise<void>((r) => srv.close(() => r()));
    expect(await roomPortFree('127.0.0.1', port)).toBe(true);
  });
});
