import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LAB_CHANNELS, labContract } from './contract';
import { KEYBOARD_PLAN, expectedCodes, testPoints, toAbsolute } from './geometry';
import { detectRadmin } from './radmin';
import { ReportStore, renderText, resolveLabDir, safeLabFile } from './report';
import { parseToolOutput } from './audio';

describe('coordenadas do SendInput', () => {
  const vs = { x: 0, y: 0, width: 1366, height: 768 };
  it('cantos da tela viram 0 e 65535', () => {
    expect(toAbsolute(0, 0, vs)).toEqual({ dx: 0, dy: 0 });
    expect(toAbsolute(1365, 767, vs)).toEqual({ dx: 65535, dy: 65535 });
  });
  it('meio da tela vira ~32767', () => {
    const r = toAbsolute(683, 384, vs);
    expect(Math.abs(r.dx - 32791)).toBeLessThan(40);
    expect(Math.abs(r.dy - 32810)).toBeLessThan(60);
  });
  it('funciona com monitor à esquerda (área virtual com x negativo)', () => {
    const multi = { x: -1920, y: 0, width: 1920 + 1366, height: 1080 };
    expect(toAbsolute(-1920, 0, multi).dx).toBe(0);
    expect(toAbsolute(0, 0, multi).dx).toBe(Math.round((1920 * 65535) / (multi.width - 1)));
  });
  it('nunca sai da faixa', () => {
    expect(toAbsolute(-99999, 99999, vs)).toEqual({ dx: 0, dy: 65535 });
  });
  it('ida e volta erra no máximo 1 pixel', () => {
    for (const x of [0, 1, 500, 1000, 1365]) {
      const { dx } = toAbsolute(x, 0, vs);
      const back = (dx * (vs.width - 1)) / 65535;
      expect(Math.abs(back - x)).toBeLessThanOrEqual(1);
    }
  });
});

describe('pontos de teste', () => {
  it('5 pontos dentro do retângulo', () => {
    const pts = testPoints({ x: 100, y: 200, width: 400, height: 170 });
    expect(pts).toHaveLength(5);
    for (const p of pts) {
      expect(p.x).toBeGreaterThan(100);
      expect(p.x).toBeLessThan(500);
      expect(p.y).toBeGreaterThan(200);
      expect(p.y).toBeLessThan(370);
    }
  });
});

describe('plano de teclado ABNT2', () => {
  it('texto esperado e códigos físicos', () => {
    expect(KEYBOARD_PLAN.expectedAbnt2).toBe('teste çáãÇ/?');
    expect(expectedCodes()).toEqual([
      'KeyT',
      'KeyE',
      'KeyS',
      'KeyT',
      'KeyE',
      'Space',
      'Semicolon',
      'BracketLeft',
      'KeyA',
      'Quote',
      'KeyA',
      'Semicolon',
      'KeyQ',
      'KeyW',
    ]);
  });
  it('AltGr é a tecla Alt direita estendida', () => {
    const altgr = KEYBOARD_PLAN.chords.at(-1)!.hold[0]!;
    expect(altgr).toMatchObject({ scan: 0x38, extended: true, code: 'AltRight' });
  });
});

describe('detecção do Radmin', () => {
  const mk = (address: string, internal = false) => ({
    address,
    family: 'IPv4' as const,
    internal,
    netmask: '255.0.0.0',
    mac: '00:00:00:00:00:00',
    cidr: null,
  });
  it('acha pelo nome', () => {
    const r = detectRadmin({ 'Radmin VPN': [mk('26.10.20.30')], Ethernet: [mk('192.168.0.5')] });
    expect(r.radmin).toEqual({ name: 'Radmin VPN', address: '26.10.20.30' });
    expect(r.all).toHaveLength(2);
  });
  it('acha pela faixa 26.x quando o nome é outro', () => {
    expect(detectRadmin({ 'Ethernet 3': [mk('26.1.2.3')] }).radmin?.address).toBe('26.1.2.3');
  });
  it('não acha quando não existe', () => {
    expect(
      detectRadmin({ Wi: [mk('192.168.1.2')], lo: [mk('127.0.0.1', true)] }).radmin,
    ).toBeNull();
  });
});

describe('relatório', () => {
  it('cria a pasta dentro do projeto quando ele existe', () => {
    const desk = mkdtempSync(join(tmpdir(), 'desk-'));
    const fallback = mkdtempSync(join(tmpdir(), 'fb-'));
    expect(resolveLabDir(desk, fallback)).toBe(join(fallback, 'laboratorio'));
  });
  it('grava JSON e texto legível', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lab-'));
    const store = new ReportStore(dir, { windows: '10.0.26100' });
    store.save('t6-radmin', 'ok', 'Radmin encontrado', { a: 1 });
    const json = JSON.parse(readFileSync(join(dir, 'relatorio.json'), 'utf8'));
    expect(json.results['t6-radmin'].status).toBe('ok');
    const txt = readFileSync(join(dir, 'relatorio.txt'), 'utf8');
    expect(txt).toContain('✅ OK — Radmin encontrado');
    expect(txt).toContain('(não executado)');
    expect(renderText(store.get())).toContain('6. Radmin no seu PC');
  });
  it('nomes de arquivo seguros', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lab-'));
    expect(safeLabFile(dir, 't1-apps.wav')).toBe(join(dir, 't1-apps.wav'));
    for (const bad of ['../x.wav', 'a/b.wav', 'x.exe', '.oculto.wav', 'C:\\x.wav', '']) {
      expect(safeLabFile(dir, bad)).toBeNull();
    }
  });
});

describe('saída do tf-audio', () => {
  it('lê a última linha JSON', () => {
    expect(parseToolOutput('lixo\n{"ok":true,"x":1}\n')).toEqual({
      ok: true,
      data: { ok: true, x: 1 },
    });
  });
  it('erro reportado pela ferramenta', () => {
    const r = parseToolOutput(
      '{"ok":false,"error":"ActivateAudioInterfaceAsync","hr":"0x80070057"}',
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('0x80070057');
  });
  it('saída vazia ou inválida', () => {
    expect(parseToolOutput('').ok).toBe(false);
    expect(parseToolOutput('{quebrado').ok).toBe(false);
  });
});

describe('contrato IPC do laboratório', () => {
  it('lista fechada e validação', () => {
    expect(LAB_CHANNELS).toContain('lab:audio-capture');
    const cap = labContract['lab:audio-capture'].request;
    expect(cap.safeParse({ mode: 'include', pids: [1], seconds: 4, file: 'a.wav' }).success).toBe(
      true,
    );
    expect(
      cap.safeParse({ mode: 'include', pids: [1], seconds: 4, file: '../a.wav' }).success,
    ).toBe(false);
    expect(cap.safeParse({ mode: 'include', pids: [], seconds: 4, file: 'a.wav' }).success).toBe(
      false,
    );
    expect(cap.safeParse({ mode: 'all', pids: [1], seconds: 4, file: 'a.wav' }).success).toBe(
      false,
    );
    expect(cap.safeParse({ mode: 'include', pids: [1], seconds: 99, file: 'a.wav' }).success).toBe(
      false,
    );
    const inj = labContract['lab:inject'].request;
    expect(inj.safeParse({ what: 'f8' }).success).toBe(true);
    expect(inj.safeParse({ what: 'alt-f4' }).success).toBe(false);
  });
});
