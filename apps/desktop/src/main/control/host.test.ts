import { describe, expect, it } from 'vitest';
import type { ControlState } from '@tf/protocol';
import { ControlHost, FakeInput, pointIn, type PhysRect } from './host';
import { scanFor } from './keymap';
import { isEmergency, toAbsolute } from './win-input';

/** Relógio e agenda de mentira (controle total do tempo). */
function clock() {
  let now = 1_000;
  const jobs: { at: number; fn: () => void }[] = [];
  return {
    now: () => now,
    schedule: (fn: () => void, ms: number) => {
      const job = { at: now + ms, fn };
      jobs.push(job);
      return () => {
        const i = jobs.indexOf(job);
        if (i >= 0) jobs.splice(i, 1);
      };
    },
    advance(ms: number) {
      now += ms;
      for (const j of [...jobs].sort((a, b) => a.at - b.at)) {
        if (j.at <= now && jobs.includes(j)) {
          jobs.splice(jobs.indexOf(j), 1);
          j.fn();
        }
      }
    },
  };
}

const STAR = { controllerId: 'aaaaaaaaaaaaaaaa', name: 'Beto', mouse: true, keyboard: true };
const SCREEN: PhysRect = { x: 1366, y: 0, width: 1920, height: 1080 }; // segundo monitor

function setup(opts: { backend?: boolean; screen?: PhysRect | null; present?: boolean } = {}) {
  const input = new FakeInput();
  const c = clock();
  const states: ControlState[] = [];
  const cursors: { x: number; y: number }[] = [];
  let screen: PhysRect | null = opts.screen === undefined ? SCREEN : opts.screen;
  const host = new ControlHost({
    isPresent: () => opts.present !== false,
    backend: () => (opts.backend === false ? null : input),
    screenRect: () => screen,
    onState: (s) => states.push(s),
    onCursor: (x, y) => cursors.push({ x, y }),
    now: c.now,
    schedule: c.schedule,
  });
  // Por padrão a pessoa já pediu (o processo principal viu o pedido chegar pela sala).
  host.noteRequest(STAR.controllerId);
  return {
    host,
    input,
    clock: c,
    states,
    cursors,
    setScreen: (r: PhysRect | null) => {
      screen = r;
    },
  };
}

describe('Etapa 6: porteiro do controle remoto', () => {
  it('só libera com a tela inteira, no Windows, para uma pessoa por vez', () => {
    expect(setup({ backend: false }).host.grant(STAR)).toMatchObject({ ok: false });
    expect(setup({ screen: null }).host.grant(STAR).message).toMatch(/tela inteira/);
    const { host, states } = setup();
    expect(host.grant({ ...STAR, mouse: false, keyboard: false }).ok).toBe(false);
    expect(host.grant(STAR).ok).toBe(true);
    expect(states.at(-1)).toMatchObject({ active: true, name: 'Beto', paused: false });
    expect(host.grant({ ...STAR, controllerId: 'bbbbbbbbbbbbbbbb' }).message).toMatch(
      /Já tem alguém/,
    );
  });

  it('só libera para quem pediu pela sala, há pouco, e ainda está na sala', () => {
    const a = setup();
    expect(a.host.grant({ ...STAR, controllerId: 'cccccccccccccccc' }).message).toMatch(
      /não vale mais/,
    );
    a.clock.advance(36_000);
    expect(a.host.grant(STAR).ok).toBe(false); // pedido velho
    a.host.noteRequest(STAR.controllerId);
    expect(a.host.grant(STAR).ok).toBe(true);
    const gone = setup({ present: false });
    expect(gone.host.grant(STAR).message).toMatch(/não está mais na sala/);
    const quit = setup();
    quit.host.dropRequest(STAR.controllerId);
    expect(quit.host.grant(STAR).ok).toBe(false);
  });

  it('coordenadas 0–1 caem na tela transmitida (pixels físicos, segundo monitor)', () => {
    expect(pointIn(SCREEN, 0, 0)).toEqual({ px: 1366, py: 0 });
    expect(pointIn(SCREEN, 1, 1)).toEqual({ px: 1366 + 1919, py: 1079 });
    const { host, input } = setup();
    host.grant(STAR);
    expect(host.input(STAR.controllerId, [{ t: 'm', x: 0.5, y: 0.5, s: 1 }])).toBe(1);
    expect(input.events.at(-1)).toEqual({ t: 'move', x: 1366 + 960, y: 540 });
  });

  it('movimento fora de ordem é descartado; de quem não tem permissão, ignorado', () => {
    const { host, input } = setup();
    host.grant(STAR);
    host.input(STAR.controllerId, [{ t: 'm', x: 0.1, y: 0.1, s: 5 }]);
    expect(host.input(STAR.controllerId, [{ t: 'm', x: 0.9, y: 0.9, s: 4 }])).toBe(0);
    expect(host.input('bbbbbbbbbbbbbbbb', [{ t: 'm', x: 0.9, y: 0.9, s: 9 }])).toBe(0);
    expect(input.events).toHaveLength(1);
  });

  it('mouse e teclado separados', () => {
    const only = setup();
    only.host.grant({ ...STAR, keyboard: false });
    expect(only.host.input(STAR.controllerId, [{ t: 'k', c: 'KeyA', d: true }])).toBe(0);
    expect(only.host.input(STAR.controllerId, [{ t: 'w', dx: 0, dy: 120 }])).toBe(1);
    const kb = setup();
    kb.host.grant({ ...STAR, mouse: false });
    expect(kb.host.input(STAR.controllerId, [{ t: 'b', b: 0, d: true, x: 0.5, y: 0.5 }])).toBe(0);
    expect(kb.host.input(STAR.controllerId, [{ t: 'k', c: 'KeyA', d: true }])).toBe(1);
    expect(kb.input.events).toEqual([{ t: 'key', scan: 0x1e, ext: false, down: true }]);
  });

  it('clique: move até o ponto e aperta; soltar sem ter apertado não vale', () => {
    const { host, input } = setup();
    host.grant(STAR);
    expect(host.input(STAR.controllerId, [{ t: 'b', b: 2, d: false, x: 0, y: 0 }])).toBe(0);
    host.input(STAR.controllerId, [
      { t: 'b', b: 0, d: true, x: 0, y: 0 },
      { t: 'b', b: 0, d: false, x: 0, y: 0 },
    ]);
    expect(input.events).toEqual([
      { t: 'move', x: 1366, y: 0 },
      { t: 'button', b: 0, down: true },
      { t: 'move', x: 1366, y: 0 },
      { t: 'button', b: 0, down: false },
    ]);
  });

  it('o dono mexeu: pausa 1,5 s soltando o que estava apertado; renova a cada movimento', () => {
    const { host, input, clock: c, states } = setup();
    host.grant(STAR);
    host.input(STAR.controllerId, [
      { t: 'k', c: 'ShiftLeft', d: true },
      { t: 'b', b: 0, d: true, x: 0.5, y: 0.5 },
    ]);
    input.events.length = 0;
    host.physical();
    expect(states.at(-1)?.paused).toBe(true);
    expect(input.events).toEqual([
      { t: 'key', scan: 0x2a, ext: false, down: false },
      { t: 'button', b: 0, down: false },
    ]);
    expect(host.input(STAR.controllerId, [{ t: 'm', x: 0.2, y: 0.2, s: 1 }])).toBe(0);
    c.advance(1_000);
    host.physical(); // mexeu de novo
    c.advance(1_000);
    expect(states.at(-1)?.paused).toBe(true);
    c.advance(600);
    expect(states.at(-1)?.paused).toBe(false);
    expect(host.input(STAR.controllerId, [{ t: 'm', x: 0.2, y: 0.2, s: 2 }])).toBe(1);
  });

  it('emergência / qualquer fim: acaba na hora e nada fica preso', () => {
    const { host, input, states } = setup();
    host.grant(STAR);
    host.input(STAR.controllerId, [{ t: 'k', c: 'ControlLeft', d: true }]);
    host.emergency();
    expect(states.at(-1)).toMatchObject({ active: false, reason: 'emergency' });
    expect(input.events.at(-1)).toEqual({ t: 'key', scan: 0x1d, ext: false, down: false });
    expect(host.input(STAR.controllerId, [{ t: 'k', c: 'KeyA', d: true }])).toBe(0);
    host.end('owner'); // já acabou: não avisa de novo
    expect(states.filter((s) => !s.active)).toHaveLength(1);
  });

  it('cliques de quem controla em cima do "Retomar" não valem (nem o soltar)', () => {
    const { host, input } = setup();
    host.grant(STAR);
    host.setBlocked({ x: 1366 + 900, y: 0, width: 200, height: 40 });
    expect(host.input(STAR.controllerId, [{ t: 'b', b: 0, d: true, x: 0.5, y: 0 }])).toBe(0);
    expect(host.input(STAR.controllerId, [{ t: 'b', b: 0, d: false, x: 0.5, y: 0 }])).toBe(0);
    expect(input.events).toEqual([]);
    expect(host.input(STAR.controllerId, [{ t: 'b', b: 0, d: true, x: 0.5, y: 0.5 }])).toBe(1);
  });

  it('enxurrada: no máximo 600 eventos por segundo', () => {
    const { host, clock: c } = setup();
    host.grant(STAR);
    const many = Array.from({ length: 64 }, () => ({ t: 'w' as const, dx: 0, dy: 120 }));
    let applied = 0;
    for (let i = 0; i < 11; i += 1) applied += host.input(STAR.controllerId, many);
    expect(applied).toBe(600);
    c.advance(1_000);
    expect(host.input(STAR.controllerId, many)).toBe(64);
  });

  it('enxurrada nunca impede de soltar tecla/botão (nada fica preso)', () => {
    const { host, input } = setup();
    host.grant(STAR);
    host.input(STAR.controllerId, [{ t: 'k', c: 'ShiftLeft', d: true }]);
    const many = Array.from({ length: 64 }, () => ({ t: 'w' as const, dx: 0, dy: 120 }));
    for (let i = 0; i < 10; i += 1) host.input(STAR.controllerId, many);
    expect(host.input(STAR.controllerId, [{ t: 'k', c: 'ShiftLeft', d: false }])).toBe(1);
    expect(input.events.at(-1)).toEqual({ t: 'key', scan: 0x2a, ext: false, down: false });
  });

  it('setinha com o nome: posição no máximo ~30 vezes por segundo', () => {
    const { host, cursors, clock: c } = setup();
    host.grant(STAR);
    host.input(STAR.controllerId, [
      { t: 'm', x: 0.1, y: 0.1, s: 1 },
      { t: 'm', x: 0.2, y: 0.2, s: 2 },
    ]);
    c.advance(40);
    host.input(STAR.controllerId, [{ t: 'm', x: 0.3, y: 0.3, s: 3 }]);
    expect(cursors).toEqual([
      { x: 0.1, y: 0.1 },
      { x: 0.3, y: 0.3 },
    ]);
  });
});

describe('Etapa 6: teclas, emergência e coordenadas do Windows', () => {
  it('tecla pelo lugar físico (ABNT2 incluído); Win e Pause ficam de fora', () => {
    expect(scanFor('KeyA')).toEqual({ scan: 0x1e, ext: false });
    expect(scanFor('Semicolon')).toEqual({ scan: 0x27, ext: false }); // Ç
    expect(scanFor('IntlRo')).toEqual({ scan: 0x73, ext: false }); // / ?
    expect(scanFor('AltRight')).toEqual({ scan: 0x38, ext: true }); // AltGr
    expect(scanFor('ArrowUp')).toEqual({ scan: 0x48, ext: true });
    expect(scanFor('Escape')).toEqual({ scan: 0x01, ext: false });
    expect(scanFor('MetaLeft')).toBeNull();
    expect(scanFor('Pause')).toBeNull();
    expect(scanFor('toString')).toBeNull();
  });
  it('Ctrl+Shift+Pause (ou Break) só com Ctrl e Shift apertados', () => {
    expect(isEmergency(0x13, new Set([0xa2, 0xa0]))).toBe(true);
    expect(isEmergency(0x03, new Set([0x11, 0x10]))).toBe(true);
    expect(isEmergency(0x13, new Set([0xa2]))).toBe(false);
    expect(isEmergency(0x41, new Set([0xa2, 0xa0]))).toBe(false);
  });
  it('pixel físico → 0–65535 na área de todas as telas', () => {
    const vs = { x: 0, y: 0, width: 3286, height: 1080 };
    expect(toAbsolute(0, 0, vs)).toEqual({ dx: 0, dy: 0 });
    expect(toAbsolute(3285, 1079, vs)).toEqual({ dx: 65535, dy: 65535 });
    expect(toAbsolute(-50, 5000, vs)).toEqual({ dx: 0, dy: 65535 });
  });
});
