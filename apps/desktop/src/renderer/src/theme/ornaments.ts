import type { CardSuit } from '@tf/protocol';

/**
 * Bordas decoradas do tema Joker (baralho), desenhadas como UM desenho só (SVG) por moldura.
 * Regras do visual:
 * - as linhas dão a volta inteira, sem emenda;
 * - os símbolos (losangos dos cantos, coroa do meio) fazem parte da borda: as linhas chegam
 *   e se prendem neles — nada de "adesivo" com fundo escuro por cima;
 * - toda divisória termina com um fecho;
 * - naipes entre as linhas, sem nenhum cortado pela metade.
 * Só gera desenhos fixos (nenhum texto vindo de pessoas entra aqui).
 */

export const COLORS = {
  gold: '#d9a441',
  goldLo: '#8a6020',
  goldHi: '#ffe2a0',
  red: '#c23a52',
  wine: '#7a1f3a',
  tile: '#0d080b',
  panel: '#120b0f',
  bg: '#080709',
} as const;

/** Meia distância entre as duas linhas da faixa. */
const L = 3.5;
const PIP_STEP = 24;
const CORNER_R = 11;
const CENTER_R = 13;

const SUIT_PATH: Record<CardSuit, string> = {
  h: 'M0 .9C-1.25 0-1.05-1-.5-1C-.2-1 0-.8 0-.55C0-.8.2-1 .5-1C1.05-1 1.25 0 0 .9Z',
  d: 'M0-1L.7 0 0 1-.7 0Z',
  s: 'M0-1C1.25-.1.95.6.42.5C.22.48.12.38.06.28L.26.95H-.26L-.06.28C-.12.38-.22.48-.42.5C-.95.6-1.25-.1 0-1Z',
  c: 'M0-.95A.4.4 0 1 1 .02-.15A.4.4 0 1 1 .5.45L.35.4.24.95H-.24L-.35.4A.4.4 0 1 1-.02-.15A.4.4 0 1 1 0-.95Z',
};

export const isRedSuit = (s: CardSuit) => s === 'h' || s === 'd';

const n = (v: number) => Math.round(v * 100) / 100;

export function suitSvg(s: CardSuit, x: number, y: number, size: number, color?: string): string {
  const fill = color ?? (isRedSuit(s) ? COLORS.red : COLORS.gold);
  return `<path d="${SUIT_PATH[s]}" transform="translate(${n(x)} ${n(y)}) scale(${size})" fill="${fill}"/>`;
}

const PIP_ORDER: CardSuit[] = ['s', 'h', 'd', 'c'];

/** Faixa: duas linhas + naipes entre elas, de (x1,y1) a (x2,y2) (horizontal ou vertical). */
function band(x1: number, y1: number, x2: number, y2: number): string {
  const hz = y1 === y2;
  let o = '';
  for (const d of [-L, L]) {
    o += hz
      ? `<line x1="${n(x1)}" y1="${n(y1 + d)}" x2="${n(x2)}" y2="${n(y2 + d)}" stroke="${COLORS.gold}"/>`
      : `<line x1="${n(x1 + d)}" y1="${n(y1)}" x2="${n(x2 + d)}" y2="${n(y2)}" stroke="${COLORS.gold}"/>`;
  }
  const len = Math.abs(hz ? x2 - x1 : y2 - y1) - PIP_STEP;
  if (len > 0) {
    const count = Math.max(1, Math.round(len / PIP_STEP));
    const step = len / count;
    for (let i = 0; i <= count; i++) {
      const q = PIP_STEP / 2 + i * step;
      const x = hz ? Math.min(x1, x2) + q : x1;
      const y = hz ? y1 : Math.min(y1, y2) + q;
      o += suitSvg(PIP_ORDER[i % 4] ?? 's', x, y, 2.6);
    }
  }
  return o;
}

/** Losango de contorno duplo onde as linhas se prendem. */
function holder(x: number, y: number, r: number, fill: string): string {
  const i = r - 2.8;
  return (
    `<path d="M${n(x)} ${n(y - r)}L${n(x + r)} ${n(y)} ${n(x)} ${n(y + r)} ${n(x - r)} ${n(y)}Z" fill="${fill}" stroke="${COLORS.gold}"/>` +
    `<path d="M${n(x)} ${n(y - i)}L${n(x + i)} ${n(y)} ${n(x)} ${n(y + i)} ${n(x - i)} ${n(y)}Z" fill="none" stroke="${COLORS.goldLo}" stroke-width=".8"/>`
  );
}

/** Coroa de bobo da corte (3 pontas com guizos). */
function crown(x: number, y: number): string {
  return (
    `<path d="M${x - 6} ${y + 3.5}L${x - 4.5} ${y - 2} ${x - 2} ${y + 1.5} ${x} ${y - 4} ${x + 2} ${y + 1.5} ${x + 4.5} ${y - 2} ${x + 6} ${y + 3.5}Z" fill="${COLORS.wine}" stroke="${COLORS.gold}" stroke-width=".8"/>` +
    `<circle cx="${x - 4.5}" cy="${y - 2.8}" r="1.1" fill="${COLORS.gold}"/>` +
    `<circle cx="${x}" cy="${y - 4.8}" r="1.1" fill="${COLORS.gold}"/>` +
    `<circle cx="${x + 4.5}" cy="${y - 2.8}" r="1.1" fill="${COLORS.gold}"/>`
  );
}

/** Folga em volta da moldura reservada para o desenho da borda. */
export const FRAME_PAD = 18;

/**
 * Borda completa de uma moldura de W×H (coordenadas a partir do canto da moldura;
 * o SVG deve ser posicionado FRAME_PAD px para fora).
 */
export function frameBorderSvg(
  w: number,
  h: number,
  opts: { centerBottom?: boolean; fill?: string; tone?: 'gold' | 'danger' } = {},
): string {
  const W = Math.round(w);
  const H = Math.round(h);
  const fill = opts.fill ?? COLORS.tile;
  const k = CORNER_R - L;
  const km = CENTER_R - L;
  let o = band(k, 0, W - k, 0);
  o += opts.centerBottom
    ? band(k, H, W / 2 - km, H) + band(W / 2 + km, H, W - k, H)
    : band(k, H, W - k, H);
  o += band(0, k, 0, H - k) + band(W, k, W, H - k);
  const corners: [number, number, CardSuit][] = [
    [0, 0, 's'],
    [W, 0, 'h'],
    [0, H, 'c'],
    [W, H, 'd'],
  ];
  for (const [x, y, s] of corners) o += holder(x, y, CORNER_R, fill) + suitSvg(s, x, y, 4.2);
  if (opts.centerBottom) o += holder(W / 2, H, CENTER_R, fill) + crown(W / 2, H);
  // Avisos de problema: o dourado das linhas vira vermelho (o resto do desenho fica igual).
  if (opts.tone === 'danger') o = o.replaceAll(`stroke="${COLORS.gold}"`, `stroke="${COLORS.red}"`);
  return `<g transform="translate(${FRAME_PAD + 0.5} ${FRAME_PAD + 0.5})">${o}</g>`;
}

export const RULE_HEIGHT = 22;

/** Divisória horizontal com coroa no meio e fecho nas pontas. */
export function ruleSvg(w: number, fill: string = COLORS.panel): string {
  const W = Math.round(w);
  const cy = RULE_HEIGHT / 2;
  const k = CORNER_R - L;
  const cap = (x: number, dir: number) =>
    `<line x1="${x}" y1="${cy - L}" x2="${x}" y2="${cy + L}" stroke="${COLORS.gold}"/>` +
    `<path d="M${x - dir * 2} ${cy}L${x - dir * 5} ${cy - 3} ${x - dir * 8} ${cy} ${x - dir * 5} ${cy + 3}Z" fill="${COLORS.red}" stroke="${COLORS.gold}" stroke-width=".7"/>`;
  if (W < 60) return '';
  const o =
    band(10, cy, W / 2 - k, cy) +
    band(W / 2 + k, cy, W - 10, cy) +
    cap(10, -1) +
    cap(W - 10, 1) +
    holder(W / 2, cy, CORNER_R, fill) +
    crown(W / 2, cy);
  return `<g transform="translate(.5 .5)">${o}</g>`;
}

export const VSEP_WIDTH = 12;

/** Separador vertical entre colunas (de cima a baixo da janela). */
export function vsepSvg(h: number): string {
  return `<g transform="translate(.5 0)">${band(5.5, -PIP_STEP, 5.5, Math.round(h) + PIP_STEP)}</g>`;
}

/** Losango pequeno para as pontas dos botões. */
export function nubSvg(): string {
  return `<path d="M5 0L10 5 5 10 0 5Z" fill="${COLORS.wine}" stroke="${COLORS.gold}"/>`;
}

export const TITLE_BAND_HEIGHT = 14;

/**
 * Faixa embaixo da barra de título: atravessa a janela de ponta a ponta e, onde os
 * separadores das colunas descem, as linhas se prendem num losango (sem emendas).
 */
export function titleBandSvg(w: number, junctions: number[]): string {
  const W = Math.round(w);
  const cy = TITLE_BAND_HEIGHT / 2;
  const k = CORNER_R - L;
  const xs = [...junctions].filter((x) => x > k && x < W - k).sort((a, b) => a - b);
  let o = '';
  let from = -PIP_STEP;
  for (const x of xs) {
    o += band(from, cy, x - k, cy);
    from = x + k;
  }
  o += band(from, cy, W + PIP_STEP, cy);
  const suits: CardSuit[] = ['s', 'h', 'd', 'c'];
  xs.forEach((x, i) => {
    o += holder(x, cy, CORNER_R, COLORS.bg) + suitSvg(suits[i % 4] ?? 's', x, cy, 4.2);
  });
  return `<g transform="translate(.5 .5)">${o}</g>`;
}
