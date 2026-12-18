import { describe, expect, it } from 'vitest';
import { toneFraction } from './audioTools';
import { evaluateKeyboard } from './tests/T3MouseTeclado';

describe('medição do apito de teste', () => {
  const sr = 48000;
  const fft = 16384;
  const bins = (fill: number) => new Float32Array(fft / 2).fill(fill);
  it('só o apito → fração alta', () => {
    const b = bins(-140);
    const center = Math.round(1234 / (sr / fft));
    b[center] = -10;
    expect(toneFraction(b, sr, fft, 1234)).toBeGreaterThan(0.9);
  });
  it('sem apito (ruído) → fração ~0', () => {
    expect(toneFraction(bins(-60), sr, fft, 1234)).toBeLessThan(0.001);
  });
  it('silêncio total → 0', () => {
    expect(toneFraction(bins(-Infinity), sr, fft, 1234)).toBe(0);
  });
});

describe('avaliação do teclado', () => {
  const codes = [
    'KeyT',
    'KeyE',
    'KeyS',
    'KeyT',
    'KeyE',
    'Space',
    'Semicolon',
    'BracketLeft',
    'KeyA',
    'Quote',
    'KeyA',
    'Semicolon',
    'KeyQ',
    'KeyW',
  ];
  it('tudo certo no ABNT2', () => {
    expect(evaluateKeyboard(codes, 'teste çáãÇ/?')).toMatchObject({ codesOk: true, textOk: true });
  });
  it('teclas certas mas layout diferente', () => {
    expect(evaluateKeyboard(codes, "teste ;'a'a:qw")).toMatchObject({
      codesOk: true,
      textOk: false,
    });
  });
  it('tecla faltando', () => {
    expect(evaluateKeyboard(codes.slice(1), 'este')).toMatchObject({ codesOk: false });
  });
});

import { isAudioRouter } from './tests/T1SomPorApp';
describe('programas que repassam som', () => {
  it('reconhece FxSound e Voicemeeter, não o Chrome', () => {
    expect(isAudioRouter('FxSound.exe')).toBe(true);
    expect(isAudioRouter('voicemeeter.exe')).toBe(true);
    expect(isAudioRouter('voicemeeterpro.exe')).toBe(true);
    expect(isAudioRouter('chrome.exe')).toBe(false);
    expect(isAudioRouter('Spotify.exe')).toBe(false);
  });
});

describe('🎤 teste do microfone: o que o volume significa', async () => {
  const { classifyDb } = await import('./tools/Tools');
  it('mesmas faixas do aviso "microfone sem som"', () => {
    expect(classifyDb(-100).kind).toBe('dead');
    expect(classifyDb(-90).kind).toBe('dead');
    expect(classifyDb(-75).kind).toBe('hiss');
    expect(classifyDb(-30).kind).toBe('voice');
  });
});
