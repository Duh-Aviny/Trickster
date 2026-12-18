import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ nativeImage: { createFromBitmap: vi.fn() } }));
const { diamondBitmap, requestAttention, setSharingBadge, SHARING_TIP } = await import('./taskbar');

function fakeWin(focused = false) {
  return {
    isDestroyed: () => false,
    isFocused: () => focused,
    setOverlayIcon: vi.fn(),
    setThumbnailToolTip: vi.fn(),
    flashFrame: vi.fn(),
  };
}

describe('barra de tarefas', () => {
  it('pontinho vermelho só enquanto transmite, só no Windows', () => {
    const win = fakeWin();
    const icon = {} as never;
    setSharingBadge(win, true, 'win32', () => icon);
    expect(win.setOverlayIcon).toHaveBeenLastCalledWith(icon, SHARING_TIP);
    expect(win.setThumbnailToolTip).toHaveBeenLastCalledWith('Transmitindo a tela');
    setSharingBadge(win, false, 'win32', () => icon);
    expect(win.setOverlayIcon).toHaveBeenLastCalledWith(null, '');
    const linux = fakeWin();
    setSharingBadge(linux, true, 'linux', () => icon);
    expect(linux.setOverlayIcon).not.toHaveBeenCalled();
    setSharingBadge(null, true, 'win32', () => icon); // sem janela: não quebra
  });

  it('pisca só se a janela não estiver na frente', () => {
    const back = fakeWin(false);
    expect(requestAttention(back)).toBe(true);
    expect(back.flashFrame).toHaveBeenCalledWith(true);
    const front = fakeWin(true);
    expect(requestAttention(front)).toBe(false);
    expect(front.flashFrame).not.toHaveBeenCalled();
    expect(requestAttention(null)).toBe(false);
  });

  it('o aviso é um naipe de ouros dourado com borda escura, fundo transparente', () => {
    const b = diamondBitmap(16);
    expect(b.length).toBe(16 * 16 * 4);
    const px = (x: number, y: number) => [...b.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)];
    for (const [x, y] of [
      [0, 0],
      [15, 0],
      [0, 15],
      [15, 15],
      [1, 8],
    ] as const) {
      expect(px(x, y)[3]).toBe(0); // fora do losango: transparente
    }
    const [bl, g, r, a] = px(8, 10); // miolo dourado
    expect(a).toBe(255);
    expect(r).toBeGreaterThan(220);
    expect(g).toBeGreaterThan(150);
    expect(bl).toBeLessThan(110);
    const tip = px(8, 0); // ponta de cima: borda escura
    expect(tip[3]).toBeGreaterThan(0);
    expect(tip[2]).toBeLessThan(120);
  });
});
