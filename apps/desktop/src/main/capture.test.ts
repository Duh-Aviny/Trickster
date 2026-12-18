import { describe, expect, it } from 'vitest';
import type { DesktopCapturerSource } from 'electron';
import { CaptureChooser, chooseMessage } from './capture';
import { FakeWindows, hwndOfSourceId, pickTaskbarWindows, type RawWindow } from './win-windows';

const img = (empty = false) =>
  ({
    isEmpty: () => empty,
    toDataURL: () => 'data:image/png;base64,AAAA',
  }) as unknown as DesktopCapturerSource['thumbnail'];
const src = (id: string, name: string): DesktopCapturerSource =>
  ({
    id,
    name,
    thumbnail: img(),
    display_id: '',
    appIcon: img(true),
  }) as unknown as DesktopCapturerSource;

describe('janelinha de escolha da tela', () => {
  const sources = [
    src('screen:0:0', 'Entire screen'),
    src('window:1:0', 'Chrome'),
    src('window:99:0', 'Trickster'),
  ];
  const make = () =>
    new CaptureChooser({
      getSources: () => Promise.resolve(sources),
      ownWindowIds: () => ['window:99:0'],
    });

  it('lista telas como "Tela 1" e esconde a janela do próprio programa', async () => {
    const list = await make().list();
    expect(list.map((s) => [s.name, s.kind])).toEqual([
      ['Tela 1', 'screen'],
      ['Chrome', 'window'],
    ]);
  });

  it('só entrega a fonte escolhida, uma vez, e dentro de 30 s', async () => {
    const c = make();
    expect(c.take()).toBeNull(); // nada escolhido → recusa
    await c.list();
    expect(await c.choose('window:inventada')).toBe('gone');
    expect(await c.choose('window:1:0')).toBe('ok');
    expect(c.take()?.id).toBe('window:1:0');
    expect(c.take()).toBeNull(); // consumida
    await c.choose('screen:0:0');
    expect(c.take(Date.now() + 31_000)).toBeNull(); // expirou
  });
});

describe('0.5.5: janelas minimizadas na lista', () => {
  const fakeApi = (minimized: boolean, restoreOk = true) => {
    const calls: number[] = [];
    return {
      calls,
      api: {
        list: () => [
          { hwnd: 1, title: 'Chrome', pid: 10, exe: 'C:\\chrome.exe', minimized: false },
          { hwnd: 7, title: 'Discord', pid: 11, exe: 'C:\\discord.exe', minimized },
        ],
        isMinimized: (h: number) => (h === 7 ? minimized : false),
        restoreBehind: () => restoreOk,
      },
      restore: (h: number) => {
        calls.push(h);
        return restoreOk;
      },
    };
  };

  it('minimizada entra depois das abertas, com o ícone do programa e o selo', async () => {
    const f = fakeApi(true);
    const c = new CaptureChooser({
      getSources: () => Promise.resolve([src('screen:0:0', 'x'), src('window:1:0', 'Chrome')]),
      ownWindowIds: () => [],
      windows: () => f.api,
      iconFor: (exe) => Promise.resolve(exe.includes('discord') ? 'data:image/png;base64,DD' : ''),
    });
    const list = await c.list();
    expect(list.map((s) => [s.id, s.name, s.minimized ?? false])).toEqual([
      ['screen:0:0', 'Tela 1', false],
      ['window:1:0', 'Chrome', false],
      ['min:7', 'Discord', true],
    ]);
    expect(list[2]?.thumbnail).toBe('data:image/png;base64,DD');
  });

  it('janela aberta (o capturador já vê) não aparece duas vezes', async () => {
    const f = fakeApi(true);
    const c = new CaptureChooser({
      getSources: () => Promise.resolve([src('window:7:0', 'Discord')]),
      ownWindowIds: () => [],
      windows: () => f.api,
    });
    expect((await c.list()).map((s) => s.id)).toEqual(['window:7:0']);
  });

  it('escolher minimizada: desminimiza, espera o capturador ver e entrega essa janela', async () => {
    const f = fakeApi(true);
    let tries = 0;
    const c = new CaptureChooser({
      getSources: () => {
        tries += 1;
        return Promise.resolve(tries < 3 ? [] : [src('window:7:0', 'Discord')]);
      },
      ownWindowIds: () => [],
      windows: () => f.api,
      restore: f.restore,
      sleep: () => Promise.resolve(),
    });
    expect(await c.choose('min:7')).toBe('ok');
    expect(f.calls).toEqual([7]);
    expect(c.take()?.id).toBe('window:7:0');
    expect(c.sharedWindow()).toEqual({ hwnd: 7, name: 'Discord' });
    c.stopShared();
    expect(c.sharedWindow()).toBeNull();
  });

  it('não conseguiu abrir (ex.: programa como administrador) → avisa; sumiu → avisa', async () => {
    const bad = fakeApi(true, false);
    const c1 = new CaptureChooser({
      getSources: () => Promise.resolve([]),
      ownWindowIds: () => [],
      restore: bad.restore,
      sleep: () => Promise.resolve(),
    });
    expect(await c1.choose('min:7')).toBe('restore-failed');
    expect(chooseMessage('restore-failed')).toMatch(/Abra ele você mesmo/);
    const good = fakeApi(true);
    const c2 = new CaptureChooser({
      getSources: () => Promise.resolve([]),
      ownWindowIds: () => [],
      restore: good.restore,
      sleep: () => Promise.resolve(),
    });
    expect(await c2.choose('min:7')).toBe('gone');
    expect(c2.take()).toBeNull();
  });

  it('transmitindo uma tela, não há janela para vigiar', async () => {
    const c = new CaptureChooser({
      getSources: () => Promise.resolve([src('screen:0:0', 'x')]),
      ownWindowIds: () => [],
    });
    await c.list();
    expect(await c.choose('screen:0:0')).toBe('ok');
    c.take();
    expect(c.sharedWindow()).toBeNull();
  });

  it('sem a peça do Windows (Linux/erro), a lista fica como antes', async () => {
    const c = new CaptureChooser({
      getSources: () => Promise.resolve([src('window:1:0', 'Chrome')]),
      ownWindowIds: () => [],
      windows: () => {
        throw new Error('koffi');
      },
    });
    expect((await c.list()).map((s) => s.id)).toEqual(['window:1:0']);
  });
});

describe('0.5.5: quais janelas do Windows entram', () => {
  const base: RawWindow = {
    hwnd: 1,
    title: 'Chrome',
    className: 'Chrome_WidgetWin_1',
    visible: true,
    minimized: true,
    cloaked: false,
    toolWindow: false,
    appWindow: false,
    owned: false,
    pid: 10,
  };
  it('mesmo critério do Alt+Tab, sem o próprio app', () => {
    const raw: RawWindow[] = [
      base,
      { ...base, hwnd: 2, visible: false }, // fechado no relógio
      { ...base, hwnd: 3, cloaked: true }, // app da loja escondido
      { ...base, hwnd: 4, title: '  ' },
      { ...base, hwnd: 5, toolWindow: true },
      { ...base, hwnd: 6, toolWindow: true, appWindow: true },
      { ...base, hwnd: 7, owned: true },
      { ...base, hwnd: 8, pid: 99 }, // Trickster
      { ...base, hwnd: 9, className: 'Progman' },
    ];
    expect(pickTaskbarWindows(raw, 99).map((w) => w.hwnd)).toEqual([1, 6]);
  });
  it('id do capturador → janela', () => {
    expect(hwndOfSourceId('window:1312:0')).toBe(1312);
    expect(hwndOfSourceId('screen:0:0')).toBeNull();
    expect(hwndOfSourceId('window:abc:0')).toBeNull();
  });
  it('janelas de mentira (testes): somem do capturador e voltam ao abrir', () => {
    const f = new FakeWindows();
    f.hide(5, 'Bloco');
    expect(f.list()).toEqual([{ hwnd: 5, title: 'Bloco', pid: 1, exe: '', minimized: true }]);
    expect(f.isMinimized(5)).toBe(true);
    expect(f.restoreBehind(5)).toBe(true);
    expect(f.isMinimized(5)).toBe(false);
    expect(f.restored).toEqual([5]);
  });
});
