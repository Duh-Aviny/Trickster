/**
 * Conversões de coordenadas para o SendInput (funções puras, testáveis no Linux).
 *
 * O SendInput com MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK usa a faixa 0..65535
 * sobre toda a área virtual (todos os monitores), em pixels FÍSICOS.
 */

export interface VirtualScreen {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function toAbsolute(px: number, py: number, vs: VirtualScreen): { dx: number; dy: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const nx = vs.width > 1 ? ((px - vs.x) * 65535) / (vs.width - 1) : 0;
  const ny = vs.height > 1 ? ((py - vs.y) * 65535) / (vs.height - 1) : 0;
  return { dx: Math.round(clamp(nx, 0, 65535)), dy: Math.round(clamp(ny, 0, 65535)) };
}

/** Pontos de teste dentro de um retângulo (cantos com margem e centro). */
export function testPoints(rect: { x: number; y: number; width: number; height: number }) {
  const m = 0.15;
  const xs = [rect.x + rect.width * m, rect.x + rect.width * (1 - m)];
  const ys = [rect.y + rect.height * m, rect.y + rect.height * (1 - m)];
  return [
    { name: 'canto superior esquerdo', x: xs[0]!, y: ys[0]! },
    { name: 'canto superior direito', x: xs[1]!, y: ys[0]! },
    { name: 'canto inferior direito', x: xs[1]!, y: ys[1]! },
    { name: 'canto inferior esquerdo', x: xs[0]!, y: ys[1]! },
    { name: 'centro', x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
  ].map((p) => ({ ...p, x: Math.round(p.x), y: Math.round(p.y) }));
}

/** Teclas físicas (scancodes do conjunto 1) para o teste de teclado ABNT2. */
export interface KeyStroke {
  scan: number;
  extended?: boolean;
  /** KeyboardEvent.code esperado (independe do layout). */
  code: string;
}
export interface KeyChord {
  /** Teclas seguradas (modificadores), na ordem. */
  hold: KeyStroke[];
  key: KeyStroke;
}

const K = {
  t: { scan: 0x14, code: 'KeyT' },
  e: { scan: 0x12, code: 'KeyE' },
  s: { scan: 0x1f, code: 'KeyS' },
  a: { scan: 0x1e, code: 'KeyA' },
  q: { scan: 0x10, code: 'KeyQ' },
  w: { scan: 0x11, code: 'KeyW' },
  space: { scan: 0x39, code: 'Space' },
  cedilla: { scan: 0x27, code: 'Semicolon' }, // tecla do Ç no ABNT2
  acute: { scan: 0x1a, code: 'BracketLeft' }, // tecla do ´ ` no ABNT2
  tilde: { scan: 0x28, code: 'Quote' }, // tecla do ~ ^ no ABNT2
  shiftL: { scan: 0x2a, code: 'ShiftLeft' },
  altGr: { scan: 0x38, extended: true, code: 'AltRight' },
} satisfies Record<string, KeyStroke>;

const press = (key: KeyStroke, ...hold: KeyStroke[]): KeyChord => ({ hold, key });

/**
 * Sequência digitada no teste e o texto esperado num teclado ABNT2.
 * Se o layout do Windows não for ABNT2, os códigos físicos continuam iguais,
 * mas o texto muda — o teste separa as duas coisas.
 */
export const KEYBOARD_PLAN: { chords: KeyChord[]; expectedAbnt2: string } = {
  chords: [
    press(K.t),
    press(K.e),
    press(K.s),
    press(K.t),
    press(K.e),
    press(K.space),
    press(K.cedilla), // ç
    press(K.acute), // ´ (tecla morta)
    press(K.a), // → á
    press(K.tilde), // ~ (tecla morta)
    press(K.a), // → ã
    press(K.cedilla, K.shiftL), // Ç
    press(K.q, K.altGr), // AltGr+Q → /
    press(K.w, K.altGr), // AltGr+W → ?
  ],
  expectedAbnt2: 'teste çáãÇ/?',
};

/** Códigos físicos esperados (keydown das teclas principais, sem os modificadores). */
export function expectedCodes(plan = KEYBOARD_PLAN): string[] {
  return plan.chords.map((c) => c.key.code);
}
