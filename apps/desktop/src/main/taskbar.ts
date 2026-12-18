import { nativeImage, type NativeImage } from 'electron';

/**
 * Avisos discretos na barra de tarefas do Windows (Etapa 5-Avisos):
 * - D-128/D-132: naipe de ouros dourado no ícone enquanto a pessoa transmite a tela (nada mais).
 * - D-129: ícone piscando quando algo acontece com a janela fora da frente.
 */

/** Losango (|dx|/w + |dy|/h ≤ 1). */
const inDiamond = (x: number, y: number, cx: number, cy: number, w: number, h: number) =>
  Math.abs(x - cx) / w + Math.abs(y - cy) / h <= 1;

/**
 * Naipe de ouros dourado com borda escura (D-132), 16×16 em BGRA, desenhado aqui mesmo —
 * sem arquivo de imagem. Suavizado com 4×4 amostras por pixel.
 */
export function diamondBitmap(size = 16): Buffer {
  const buf = Buffer.alloc(size * size * 4);
  const c = size / 2;
  const h = size * 0.48;
  const w = size * 0.36;
  const k = 0.8; // miolo dourado dentro da borda
  const hlCy = c - h * k * 0.5;
  const hlH = h * k * 0.35;
  const hlW = w * k * 0.35;
  // Cores [R, G, B]: borda, dourado, dourado claro (metade de cima), brilho.
  const EDGE = [60, 30, 8];
  const GOLD = [245, 184, 61];
  const LIGHT = [255, 215, 120];
  const SHINE = [255, 240, 190];
  const N = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let hits = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const x = px + (sx + 0.5) / N;
          const y = py + (sy + 0.5) / N;
          if (!inDiamond(x, y, c, c, w, h)) continue;
          let col = EDGE;
          if (inDiamond(x, y, c, c, w * k, h * k)) {
            col = y < c ? LIGHT : GOLD;
            if (inDiamond(x, y, c, hlCy, hlW, hlH)) col = SHINE;
          }
          r += col[0] ?? 0;
          g += col[1] ?? 0;
          b += col[2] ?? 0;
          hits++;
        }
      }
      if (hits === 0) continue;
      const i = (py * size + px) * 4;
      buf[i] = Math.round(b / hits);
      buf[i + 1] = Math.round(g / hits);
      buf[i + 2] = Math.round(r / hits);
      buf[i + 3] = Math.round((hits / (N * N)) * 255);
    }
  }
  return buf;
}

let dot: NativeImage | null = null;

/** O que usamos da janela (facilita os testes). */
export interface TaskbarWindow {
  isDestroyed(): boolean;
  isFocused(): boolean;
  setOverlayIcon(icon: NativeImage | null, description: string): void;
  setThumbnailToolTip(tip: string): void;
  flashFrame(flag: boolean): void;
}

export const SHARING_TIP = 'Transmitindo a tela';

/** Liga/desliga o naipe de ouros. Só existe no Windows. */
export function setSharingBadge(
  win: TaskbarWindow | null,
  sharing: boolean,
  platform: string = process.platform,
  makeIcon: () => NativeImage = () =>
    (dot ??= nativeImage.createFromBitmap(diamondBitmap(), { width: 16, height: 16 })),
): void {
  if (!win || win.isDestroyed() || platform !== 'win32') return;
  if (sharing) {
    win.setOverlayIcon(makeIcon(), SHARING_TIP);
    win.setThumbnailToolTip(SHARING_TIP);
  } else {
    win.setOverlayIcon(null, '');
    win.setThumbnailToolTip('');
  }
}

/** Pisca o ícone se a janela não estiver na frente (para sozinho quando ela ganha foco). */
export function requestAttention(win: TaskbarWindow | null): boolean {
  if (!win || win.isDestroyed() || win.isFocused()) return false;
  win.flashFrame(true);
  return true;
}
