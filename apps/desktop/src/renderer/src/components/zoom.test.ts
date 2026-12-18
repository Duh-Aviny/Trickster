import { describe, expect, it } from 'vitest';
import { clampZoom, panBy, ZOOM_MAX, ZOOM_NONE, zoomAt } from './zoom';

describe('zoom da tela cheia (0.4.7)', () => {
  const W = 1000;
  const H = 500;

  it('rodinha para cima aproxima apontando para o mouse; o ponto fica embaixo do mouse', () => {
    const z = zoomAt(ZOOM_NONE, -100, 800, 100, W, H);
    expect(z.s).toBeGreaterThan(1.1);
    // O ponto da imagem embaixo do mouse antes (800,100) continua lá.
    expect((800 - z.x) / z.s).toBeCloseTo(800, 5);
    expect((100 - z.y) / z.s).toBeCloseTo(100, 5);
  });

  it('para no máximo de 300% e volta ao normal girando para trás', () => {
    let z = ZOOM_NONE;
    for (let i = 0; i < 40; i++) z = zoomAt(z, -100, 500, 250, W, H);
    expect(z.s).toBe(ZOOM_MAX);
    for (let i = 0; i < 40; i++) z = zoomAt(z, 100, 500, 250, W, H);
    expect(z).toEqual(ZOOM_NONE);
  });

  it('arrastar não deixa a imagem descolar das bordas', () => {
    const z = { s: 2, x: -500, y: -250 };
    expect(panBy(z, 10_000, 10_000, W, H)).toEqual({ s: 2, x: 0, y: 0 });
    expect(panBy(z, -10_000, -10_000, W, H)).toEqual({ s: 2, x: -1000, y: -500 });
    expect(panBy(ZOOM_NONE, 50, 50, W, H)).toEqual(ZOOM_NONE);
    expect(clampZoom({ s: 0.5, x: 3, y: 3 }, W, H)).toEqual(ZOOM_NONE);
  });
});
