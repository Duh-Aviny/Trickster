import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindow, Rectangle } from 'electron';
import {
  FLOAT_DEFAULT,
  FloatWindowManager,
  fitBounds,
  isFloatRequest,
  readSavedBounds,
  resizeKeepingAspect,
} from './float-window';

const primary = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const second = { id: 2, workArea: { x: 1920, y: 0, width: 1280, height: 1024 } };

describe('janela flutuante (0.4.9)', () => {
  it('só aceita o pedido da própria janela flutuante', () => {
    expect(isFloatRequest('about:blank', 'tf-float')).toBe(true);
    expect(isFloatRequest('https://exemplo.com', 'tf-float')).toBe(false);
    expect(isFloatRequest('about:blank', 'outra')).toBe(false);
    expect(isFloatRequest('about:blank', '')).toBe(false);
  });

  it('primeira vez: canto de baixo à direita da tela principal', () => {
    const b = fitBounds(null, [primary], primary);
    expect(b).toEqual({
      x: 1920 - FLOAT_DEFAULT.width - 24,
      y: 1040 - FLOAT_DEFAULT.height - 24,
      width: FLOAT_DEFAULT.width,
      height: FLOAT_DEFAULT.height,
    });
  });

  it('lembra o lugar, inclusive no segundo monitor', () => {
    const saved = { x: 2100, y: 300, width: 640, height: 360 };
    expect(fitBounds(saved, [primary, second], primary)).toEqual(saved);
  });

  it('monitor desligado: volta para a tela principal', () => {
    const saved = { x: 2100, y: 300, width: 640, height: 360 };
    const b = fitBounds(saved, [primary], primary);
    expect(b.x).toBeLessThan(1920);
    expect(b.width).toBe(FLOAT_DEFAULT.width);
  });

  it('quase toda fora da tela também volta; um pedaço visível continua valendo', () => {
    expect(fitBounds({ x: 1900, y: 500, width: 480, height: 270 }, [primary], primary).x).toBe(
      1920 - 480 - 24,
    );
    expect(fitBounds({ x: 1700, y: 500, width: 480, height: 270 }, [primary], primary).x).toBe(
      1700,
    );
  });

  it('tamanho pelo cantinho mantém o formato e respeita mínimo e máximo', () => {
    expect(resizeKeepingAspect(480, 160, 16 / 9, 1920)).toEqual({ width: 640, height: 360 });
    expect(resizeKeepingAspect(480, -1000, 16 / 9, 1920)).toEqual({ width: 240, height: 135 });
    expect(resizeKeepingAspect(480, 5000, 16 / 9, 1920)).toEqual({ width: 1920, height: 1080 });
    // Tela em pé (celular deitado ao contrário): altura mínima garante largura maior.
    expect(resizeKeepingAspect(240, 0, 9 / 16, 1920).height).toBeGreaterThanOrEqual(135);
  });

  it('arquivo de lugar estragado é ignorado', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tf-float-'));
    const f = join(dir, 'j.json');
    expect(readSavedBounds(f)).toBeNull();
    writeFileSync(f, '{"x":"a"}');
    expect(readSavedBounds(f)).toBeNull();
    writeFileSync(f, '{"x":1,"y":2,"width":300,"height":200}');
    expect(readSavedBounds(f)).toEqual({ x: 1, y: 2, width: 300, height: 200 });
  });
});

describe('janela flutuante sem encaixe (0.5.3) e Tela separada', () => {
  const wa = { x: 0, y: 0, width: 1366, height: 728 };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;
  function fakeWin(bounds: Rectangle) {
    let b = { ...bounds };
    const handlers = new Map<string, () => void>();
    let maximized = false;
    const w = {
      isDestroyed: () => false,
      getBounds: () => ({ ...b }),
      getNormalBounds: () => ({ ...b }),
      setBounds: (n: Rectangle) => {
        b = { ...n };
      },
      getPosition: () => [b.x, b.y],
      setPosition: (x: number, y: number) => {
        b = { ...b, x, y };
      },
      setAspectRatio: vi.fn(),
      setAlwaysOnTop: vi.fn(),
      setVisibleOnAllWorkspaces: vi.fn(),
      setMenu: vi.fn(),
      maximize: vi.fn(() => {
        maximized = true;
      }),
      isMaximized: () => maximized,
      on: (ev: string, fn: () => void) => handlers.set(ev, fn),
      once: vi.fn(),
      destroy: vi.fn(),
    };
    return {
      w: w as unknown as BrowserWindow,
      bounds: () => b,
      emit: (e: string) => handlers.get(e)?.(),
    };
  }

  it('flutuante: arrastar até a borda só move (não encaixa nem muda o tamanho)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tf-float-'));
    const mgr = new FloatWindowManager(
      join(dir, 'f.json'),
      {
        displays: () => [{ id: 1, workArea: wa }],
        primary: () => ({ id: 1, workArea: wa }),
        main: () => null,
      },
      log,
    );
    const f = fakeWin({ x: 400, y: 200, width: 480, height: 270 });
    mgr.attach(f.w);
    mgr.moveBy(-400, -200);
    expect(f.bounds()).toEqual({ x: 0, y: 0, width: 480, height: 270 });
    expect('dragStart' in mgr).toBe(false);
  });

  it('tela separada: só a página em branco com o nome certo; janela comum com moldura do Windows', async () => {
    const { isSeparateRequest, SeparateWindowManager } = await import('./separate-window');
    expect(isSeparateRequest('about:blank', 'tf-sep-abcdef0123456789')).toBe(true);
    expect(isSeparateRequest('https://x.com', 'tf-sep-abcdef0123456789')).toBe(false);
    expect(isSeparateRequest('about:blank', 'tf-sep-../x')).toBe(false);
    expect(isSeparateRequest('about:blank', 'tf-float')).toBe(false);
    const dir = mkdtempSync(join(tmpdir(), 'tf-sep-'));
    const throttle = vi.fn();
    const mgr = new SeparateWindowManager(
      join(dir, 's.json'),
      {
        displays: () => [{ id: 1, workArea: wa }],
        primary: () => ({ id: 1, workArea: wa }),
        main: () => null,
        throttle,
        titleBar: { color: '#0a0709', symbolColor: '#f6d58b', height: 28 },
      },
      log,
    );
    const o = mgr.options();
    expect(o).toMatchObject({
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#0a0709', symbolColor: '#f6d58b', height: 28 },
      alwaysOnTop: false,
      skipTaskbar: false,
      maximizable: true,
      minimizable: true,
      resizable: true,
    });
    expect(o.frame).toBeUndefined(); // moldura do Windows = encaixe nativo
    // Sem lugar guardado: no meio da tela principal.
    expect(o).toMatchObject({ x: 203, y: 78, width: 960, height: 572 });
    const a = fakeWin({ x: 203, y: 78, width: 960, height: 572 });
    mgr.attach(a.w, 'tf-sep-aaaaaaaaaaaaaaaa');
    expect(mgr.count).toBe(1);
    expect(throttle).toHaveBeenCalled();
    // A segunda abre um pouco deslocada.
    expect(mgr.options()).toMatchObject({ x: 235, y: 110 });
    // Até 4 ao mesmo tempo.
    for (const id of ['b', 'c', 'd']) mgr.attach(fakeWin(wa).w, `tf-sep-${id.repeat(16)}`);
    expect(mgr.canOpen('tf-sep-eeeeeeeeeeeeeeee')).toBe(false);
    expect(mgr.canOpen('tf-sep-aaaaaaaaaaaaaaaa')).toBe(true);
  });

  it('tela separada lembra lugar, tamanho e se estava maximizada', async () => {
    const { SeparateWindowManager, readSavedSeparate } = await import('./separate-window');
    const dir = mkdtempSync(join(tmpdir(), 'tf-sep2-'));
    const file = join(dir, 's.json');
    const host = {
      displays: () => [{ id: 1, workArea: wa }],
      primary: () => ({ id: 1, workArea: wa }),
      main: () => null,
      throttle: vi.fn(),
      titleBar: { color: '#000', symbolColor: '#fff', height: 28 },
    };
    const mgr = new SeparateWindowManager(file, host, log);
    const a = fakeWin({ x: 50, y: 60, width: 700, height: 400 });
    mgr.attach(a.w, 'tf-sep-aaaaaaaaaaaaaaaa');
    a.w.maximize();
    a.emit('close');
    expect(readSavedSeparate(file)).toEqual({
      bounds: { x: 50, y: 60, width: 700, height: 400 },
      maximized: true,
    });
    const again = new SeparateWindowManager(file, host, log);
    expect(again.options()).toMatchObject({ x: 50, y: 60, width: 700, height: 400 });
    const b = fakeWin({ x: 50, y: 60, width: 700, height: 400 });
    again.attach(b.w, 'tf-sep-bbbbbbbbbbbbbbbb');
    expect(b.w.maximize).toHaveBeenCalled();
    writeFileSync(file, 'estragado');
    expect(readSavedSeparate(file)).toBeNull();
  });
});
