/**
 * Conta do zoom da transmissão em tela cheia (0.4.7, Etapa 5.7-Zoom).
 * A imagem é mostrada com `translate(x, y) scale(s)` a partir do canto de cima à esquerda.
 * O ponto que está embaixo do mouse continua embaixo do mouse depois do zoom (igual a um
 * mapa), e a imagem nunca descola das bordas (não aparece "vazio" ao arrastar).
 */
export interface ZoomState {
  /** Tamanho: 1 = normal, até ZOOM_MAX. */
  s: number;
  /** Deslocamento em pixels (sempre ≤ 0). */
  x: number;
  y: number;
}

export const ZOOM_MIN = 1;
/** Usuário: "pode ter um zoom até 300%". */
export const ZOOM_MAX = 3;
export const ZOOM_NONE: ZoomState = { s: 1, x: 0, y: 0 };

/** Prende o deslocamento para a imagem cobrir sempre a área toda. */
export function clampZoom(z: ZoomState, w: number, h: number): ZoomState {
  const s = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z.s));
  if (s <= 1.0001) return ZOOM_NONE;
  const minX = w - w * s;
  const minY = h - h * s;
  return {
    s,
    x: Math.min(0, Math.max(minX, z.x)),
    y: Math.min(0, Math.max(minY, z.y)),
  };
}

/**
 * Um giro da rodinha (deltaY do evento: negativo = para cima = aproximar), apontando para
 * (px, py) dentro da área de w × h pixels.
 */
export function zoomAt(
  z: ZoomState,
  deltaY: number,
  px: number,
  py: number,
  w: number,
  h: number,
): ZoomState {
  // ~15% por "dente" da rodinha (deltaY ≈ 100), suave em touchpads (deltaY pequeno).
  const factor = Math.exp(-Math.max(-300, Math.min(300, deltaY)) * 0.0014);
  const s2 = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z.s * factor));
  const k = s2 / z.s;
  return clampZoom({ s: s2, x: px - (px - z.x) * k, y: py - (py - z.y) * k }, w, h);
}

/** Arrastar a imagem com o zoom ligado. */
export function panBy(z: ZoomState, dx: number, dy: number, w: number, h: number): ZoomState {
  if (z.s <= 1) return z;
  return clampZoom({ s: z.s, x: z.x + dx, y: z.y + dy }, w, h);
}
