import { describe, expect, it } from 'vitest';
import { frameBorderSvg, ruleSvg, suitSvg, titleBandSvg, vsepSvg } from './ornaments';

const lines = (svg: string) =>
  [...svg.matchAll(/<line x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)"/g)].map((m) =>
    m.slice(1).map(Number),
  );

describe('bordas do tema Joker', () => {
  it('as linhas do topo começam e terminam exatamente na borda dos losangos dos cantos', () => {
    const svg = frameBorderSvg(300, 200);
    const top = lines(svg).filter(([, y1, , y2]) => y1 === y2 && Math.abs(y1!) < 5);
    expect(top).toHaveLength(2);
    // Losango de raio 11, linhas a ±3,5: encostam em x = 11 - 3,5 = 7,5.
    for (const [x1, , x2] of top) {
      expect(x1).toBe(7.5);
      expect(x2).toBe(292.5);
    }
  });

  it('com coroa embaixo, a borda de baixo para nos dois lados do losango do meio', () => {
    const svg = frameBorderSvg(300, 200, { centerBottom: true });
    const bottom = lines(svg).filter(([, y1, , y2]) => y1 === y2 && y1! > 190);
    expect(bottom).toHaveLength(4);
    const ends = bottom.map(([x1, , x2]) => [x1, x2]);
    expect(ends).toContainEqual([7.5, 140.5]);
    expect(ends).toContainEqual([159.5, 292.5]);
  });

  it('não usa estilo inline (a política de segurança bloquearia)', () => {
    for (const svg of [
      frameBorderSvg(100, 100, { centerBottom: true }),
      ruleSvg(200),
      vsepSvg(500),
    ]) {
      expect(svg).not.toMatch(/style=/);
      expect(svg).not.toMatch(/<script/);
    }
  });

  it('naipes vermelhos para copas e ouros', () => {
    expect(suitSvg('h', 0, 0, 1)).toContain('#c23a52');
    expect(suitSvg('s', 0, 0, 1)).toContain('#d9a441');
  });

  it('divisória pequena demais não desenha nada', () => {
    expect(ruleSvg(30)).toBe('');
  });

  it('aviso de problema: linhas em vermelho', () => {
    const svg = frameBorderSvg(200, 100, { tone: 'danger' });
    expect(svg).toContain('stroke="#c23a52"');
    expect(svg).not.toContain('stroke="#d9a441"');
  });

  it('faixa da barra de título: linhas param nos losangos onde as colunas descem', () => {
    const svg = titleBandSvg(1000, [270, 780]);
    const ends = lines(svg).map(([x1, , x2]) => [x1, x2]);
    // Losango de raio 11 e linhas a ±3,5 → param a 7,5 de cada junção.
    expect(ends).toContainEqual([-24, 262.5]);
    expect(ends).toContainEqual([277.5, 772.5]);
    expect(ends).toContainEqual([787.5, 1024]);
  });
});
