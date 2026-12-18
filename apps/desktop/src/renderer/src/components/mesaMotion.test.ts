import { describe, expect, it } from 'vitest';
import {
  BACK_BASE,
  arcKeyframes,
  dealKeyframes,
  leaveKeyframes,
  seatIndex,
  setMotionEnabled,
  travelKeyframes,
  MIN_STREAM_W,
  layoutBox,
  resizeEdge,
  resizedWidth,
  reducedMotion,
  sameBox,
  slideKeyframes,
  turnKeyframes,
  type Box,
} from './mesaMotion';

const translateOf = (k: Keyframe) => {
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(String(k.transform));
  return m ? [Number(m[1]), Number(m[2])] : null;
};
const fnList = (k: Keyframe) =>
  String(k.transform)
    .match(/[a-zA-Z]+\(/g)
    ?.join('') ?? '';

describe('movimento da carta que vira tela (0.4.14)', () => {
  const card: Box = { x: 100, y: 200, w: 200, h: 240 };
  const stream: Box = { x: 60, y: 180, w: 480, h: 270 };

  it('carta → tela: começa exatamente onde a carta estava e termina no lugar da tela', () => {
    const k = turnKeyframes(card, stream, stream);
    const first = k.flip[0];
    const last = k.flip[k.flip.length - 1];
    if (!first || !last) throw new Error('sem quadros');
    // centro da carta (200, 320) − centro da caixa nova (300, 315)
    expect(translateOf(first)).toEqual([-100, 5]);
    expect(translateOf(last)).toEqual([0, 0]);
    expect(String(first.transform)).toContain('rotateY(0deg) rotate(0deg)');
    expect(String(last.transform)).toContain('rotateY(180deg) rotate(-90deg)');
  });

  it('é um movimento só: todos os quadros com as mesmas funções (interpolação contínua)', () => {
    const k = turnKeyframes(card, stream, stream, true);
    const shape = fnList(k.flip[0] ?? {});
    expect(shape).toBe('translate(scale(rotateY(rotate(');
    for (const f of k.flip) expect(fnList(f)).toBe(shape);
    for (const f of k.front) expect(fnList(f)).toBe('scale(');
    for (const f of k.back) expect(fnList(f)).toBe('rotate(rotateY(scale(');
    const offsets = k.flip.map((f) => f.offset);
    expect(offsets).toEqual([...offsets].sort((a, b) => (a ?? 0) - (b ?? 0)));
  });

  it('a virada começa antes do giro acabar (sem parada no meio) e fica de lado no ponto da troca', () => {
    const k = turnKeyframes(card, stream, stream);
    const at = (o: number) => String(k.flip.find((f) => f.offset === o)?.transform);
    expect(at(0.45)).toContain('rotateY(35deg) rotate(-90deg)');
    expect(at(0.66)).toContain('rotateY(90deg)');
    // No ponto de lado, frente e verso têm o mesmo tamanho na tela: nada "pula" na troca.
    const front = String(k.front.find((f) => f.offset === 0.66)?.transform);
    const back = String(k.back.find((f) => f.offset === 0.66)?.transform);
    const [fx, fy] = (/scale\(([\d.]+), ([\d.]+)\)/.exec(front) ?? []).slice(1).map(Number);
    const [bx, by] = (/scale\(([\d.]+), ([\d.]+)\)$/.exec(back) ?? []).slice(1).map(Number);
    // frente girada: largura na tela = altura da carta × fy; altura = largura da carta × fx
    expect(card.h * (fy ?? 0)).toBeCloseTo(stream.w * (bx ?? 0), 0);
    expect(card.w * (fx ?? 0)).toBeCloseTo(stream.h * (by ?? 0), 0);
    expect(String(k.back[k.back.length - 1]?.transform)).toBe(`${BACK_BASE} scale(1, 1)`);
  });

  it('tela → carta (volta): mesma animação tocada de trás para frente, na caixa da carta', () => {
    const k = turnKeyframes(card, stream, card);
    expect(translateOf(k.flip[0] ?? {})).toEqual([0, 0]); // fim da volta: carta no lugar
    // começo da volta: a tela onde ela estava (centro 300,315 − centro da carta 200,320)
    expect(translateOf(k.flip[k.flip.length - 1] ?? {})).toEqual([100, -5]);
  });

  it('as outras cartas deslizam do lugar antigo para o novo (posição e tamanho)', () => {
    const from: Box = { x: 10, y: 20, w: 200, h: 240 };
    const to: Box = { x: 110, y: 60, w: 100, h: 120 };
    const [a, b] = slideKeyframes(from, to);
    expect(a?.transform).toBe('translate(-100px, -40px) scale(2, 2)');
    expect(b?.transform).toBe('none');
    expect(a?.transformOrigin).toBe('0 0');
  });

  it('diferença menor que 1 px não conta como mudança', () => {
    expect(sameBox({ x: 1, y: 1, w: 10, h: 10 }, { x: 1.5, y: 1.4, w: 10.2, h: 9.9 })).toBe(true);
    expect(sameBox({ x: 1, y: 1, w: 10, h: 10 }, { x: 3, y: 1, w: 10, h: 10 })).toBe(false);
  });

  it('posição medida no conteúdo da sala, somando até a raiz (rolagem e animações não mudam)', () => {
    const root = document.createElement('div');
    const mid = document.createElement('div');
    const el = document.createElement('div');
    const set = (n: HTMLElement, l: number, t: number, w: number, h: number, p: Element | null) => {
      Object.defineProperty(n, 'offsetLeft', { value: l });
      Object.defineProperty(n, 'offsetTop', { value: t });
      Object.defineProperty(n, 'offsetWidth', { value: w });
      Object.defineProperty(n, 'offsetHeight', { value: h });
      Object.defineProperty(n, 'offsetParent', { value: p });
    };
    set(el, 5, 7, 120, 90, mid);
    set(mid, 30, 40, 0, 0, root);
    expect(layoutBox(el, root)).toEqual({ x: 35, y: 47, w: 120, h: 90 });
  });

  it('sem suporte a animação (ou "reduzir movimento"): troca sem girar', () => {
    expect(reducedMotion()).toBe(true); // jsdom não tem matchMedia
  });
});

describe('mudar o tamanho da tela na mesa (0.4.15)', () => {
  const r = { left: 100, top: 50, right: 500, bottom: 275 } as DOMRect;
  it('borda direita, de baixo e canto (12 px); no meio, nada', () => {
    expect(resizeEdge(r, 495, 150)).toBe('ew');
    expect(resizeEdge(r, 300, 270)).toBe('ns');
    expect(resizeEdge(r, 495, 270)).toBe('nwse');
    expect(resizeEdge(r, 300, 150)).toBe('');
    expect(resizeEdge(r, 520, 150)).toBe(''); // fora da tela
  });
  it('largura nova mantém 16:9 e respeita o mínimo e a largura da mesa', () => {
    expect(resizedWidth('ew', 400, 100, 0, 900)).toBe(500);
    expect(resizedWidth('ns', 400, 0, 90, 900)).toBe(560); // 90 px a mais de altura = 160 de largura
    expect(resizedWidth('nwse', 400, 30, 90, 900)).toBe(560);
    expect(resizedWidth('ew', 400, 900, 0, 800)).toBe(800);
    expect(resizedWidth('ew', 400, -500, 0, 800)).toBe(MIN_STREAM_W);
  });
});

describe('animações da mesa (0.5.4)', () => {
  const ry = (k: Keyframe) => Number(/rotateY\((-?[\d.]+)deg\)/.exec(String(k.transform))?.[1]);
  const scaleOf = (k: Keyframe) =>
    Number(/scale\((-?[\d.]+), (-?[\d.]+)\)/.exec(String(k.transform))?.[1]);
  const to: Box = { x: 100, y: 100, w: 200, h: 240 };

  it('distribuir: sai do monte de costas e termina de frente no lugar', () => {
    const k = dealKeyframes({ x: 500, y: 300 }, to);
    expect(translateOf(k[0]!)).toEqual([300, 80]); // monte − centro da carta
    expect(ry(k[0]!)).toBe(180);
    expect(translateOf(k.at(-1)!)).toEqual([0, 0]);
    expect(ry(k.at(-1)!)).toBe(0);
  });
  it('viajar: meio giro (entrou/saiu) e volta inteira (recolher/mostrar), do lugar antigo', () => {
    const from: Box = { x: 400, y: 40, w: 50, h: 66 };
    const half = travelKeyframes(from, to, 'half');
    const full = travelKeyframes(from, to, 'full');
    expect(translateOf(half[0]!)).toEqual([225, -147]);
    expect(scaleOf(half[0]!)).toBe(0.25);
    expect(ry(half[1]!)).toBe(90);
    expect(ry(half[2]!)).toBe(0);
    expect(ry(full[1]!)).toBe(180);
    expect(ry(full[2]!)).toBe(360);
  });
  it('sair: vira de lado e some', () => {
    const k = leaveKeyframes();
    expect(ry(k[1]!)).toBe(90);
    expect(k.at(-1)!.opacity).toBe(0);
  });
  it('faixa → miniatura: curva para baixo, tamanho de carta no meio, uma volta, some no fim', () => {
    const from: Box = { x: 600, y: 10, w: 52, h: 68 };
    const mini: Box = { x: 10, y: 10, w: 160, h: 90 };
    const k = arcKeyframes(from, mini, { w: 208, h: 250 });
    const mid = k.find((f) => f.offset === 0.5)!;
    expect(scaleOf(mid)).toBe(1);
    expect(ry(mid)).toBe(180);
    expect(translateOf(mid)![1]).toBeGreaterThan(100); // desce pela mesa
    expect(ry(k.at(-1)!)).toBe(360);
    expect(k.at(-1)!.opacity).toBe(0);
    expect(translateOf(k[0]!)).toEqual([536, -11]);
  });
  it('todas as etapas usam a mesma lista de transformações (o navegador interpola certo)', () => {
    for (const k of [
      dealKeyframes({ x: 0, y: 0 }, to),
      travelKeyframes(to, to, 'full'),
      leaveKeyframes(),
      arcKeyframes(to, to),
    ]) {
      expect(new Set(k.map(fnList)).size).toBe(1);
    }
  });
  it('interruptor "Animações": desligado = sem animação', () => {
    setMotionEnabled(false);
    expect(reducedMotion()).toBe(true);
    setMotionEnabled(true);
  });
  it('posição entre as cartas (para escalonar a distribuição)', () => {
    const stage = document.createElement('div');
    stage.innerHTML = '<i data-seat-id="a"></i><b></b><i data-seat-id="b"></i>';
    const b = stage.querySelector<HTMLElement>('[data-seat-id="b"]')!;
    expect(seatIndex(b)).toBe(1);
  });
});
