/**
 * Etapa 6 — do lado de QUEM CONTROLA: transforma mouse/teclado em cima da imagem em eventos
 * (coordenadas 0–1 dentro da tela transmitida, teclas pelo lugar físico).
 */

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Ponto do mouse → 0–1 dentro da imagem (que fica centralizada, com faixas pretas quando o
 * formato não bate). `clamp`: movimentos fora da imagem grudam na borda (dá para chegar no
 * canto); cliques fora da imagem (nas faixas) devolvem null.
 */
export function normalizedPoint(
  clientX: number,
  clientY: number,
  rect: Rect,
  videoW: number,
  videoH: number,
  clamp: boolean,
): { x: number; y: number } | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  let cw = rect.width;
  let ch = rect.height;
  if (videoW > 0 && videoH > 0) {
    const scale = Math.min(rect.width / videoW, rect.height / videoH);
    cw = videoW * scale;
    ch = videoH * scale;
  }
  const ox = rect.left + (rect.width - cw) / 2;
  const oy = rect.top + (rect.height - ch) / 2;
  let x = (clientX - ox) / cw;
  let y = (clientY - oy) / ch;
  const outside = x < 0 || x > 1 || y < 0 || y > 1;
  if (outside && !clamp) return null;
  x = Math.min(1, Math.max(0, x));
  y = Math.min(1, Math.max(0, y));
  return { x: Math.round(x * 100_000) / 100_000, y: Math.round(y * 100_000) / 100_000 };
}

/**
 * Rodinha do navegador → unidades do Windows (120 = um "clique" da rodinha; positivo = para
 * cima/direita, como o Windows espera).
 */
export function wheelUnits(
  deltaY: number,
  deltaX: number,
  deltaMode: number,
): {
  dx: number;
  dy: number;
} {
  const k = deltaMode === 1 ? 40 : deltaMode === 2 ? 120 : 1.2;
  const lim = (v: number) => Math.max(-1200, Math.min(1200, Math.round(v)));
  return { dx: lim(deltaX * k) || 0, dy: lim(-deltaY * k) || 0 };
}

/**
 * Teclas que NÃO vão para o PC do amigo nesta etapa: Win (fica para a 6.1), Pause (atalho de
 * emergência do dono) e o F4 com Alt (Alt+F4 fica para a 6.1 — e no meu PC não fecha o app).
 */
export function forwardKey(code: string, altKey: boolean): boolean {
  if (!/^[A-Za-z0-9]{1,24}$/.test(code)) return false;
  if (code === 'MetaLeft' || code === 'MetaRight' || code === 'OSLeft' || code === 'OSRight') {
    return false;
  }
  if (code === 'Pause') return false;
  if (code === 'F4' && altKey) return false;
  return true;
}
