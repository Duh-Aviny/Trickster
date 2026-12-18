import { createContext } from 'react';

/**
 * Movimentos da mesa viva (0.4.14, D-176): a carta que vira tela, a sua carta que voa até a
 * miniatura e volta, e as outras cartas deslizando. Tudo com a Web Animations API, mexendo só
 * em `transform` — a placa de vídeo anima sozinha, então o movimento não engasga quando o app
 * está ocupado (ex.: abrindo a conexão da transmissão ao mesmo tempo).
 *
 * A carta tem dois "rostos" de verdade (frente = perfil, verso = tela) com
 * `backface-visibility: hidden`: a troca acontece sozinha quando a carta fica de lado — sem
 * temporizador e sem "rosto vazio" no meio.
 */

/** Retângulo no "papel" da sala (posição dentro do conteúdo que rola, sem transformações). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Ida (assistir, começar a transmitir) e volta (parar), combinadas com o usuário. */
export const DUR_IN = 1000;
export const DUR_OUT = 750;
/** Uma curva só do começo ao fim: acelera, gira, vira e assenta — sem parar no meio. */
export const EASE = 'cubic-bezier(.45,0,.2,1)';
/**
 * A volta toca a mesma animação de trás para frente; com a curva espelhada ela também começa
 * logo e assenta devagar no fim (com a curva normal ficaria "parada" no começo da volta).
 */
export const EASE_BACK = 'cubic-bezier(.8,0,.55,1)';
/** As outras cartas abrindo/fechando espaço. */
export const SLIDE_MS = 600;
export const SLIDE_EASE = 'cubic-bezier(.3,0,.2,1)';

/** Posição do verso escondido: deitado e de costas (volta a ficar reto no fim da virada). */
export const BACK_BASE = 'rotate(90deg) rotateY(180deg)';

/** Chave da miniatura da sua transmissão no mapa de posições. */
export const MINI_KEY = '__minha-tela__';
/** Chave do "Lugar livre". */
export const EMPTY_KEY = '__lugar-livre__';

/** Pontos da animação: [progresso, virada (Y), giro (Z)]. A virada começa antes do giro acabar. */
const STEPS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [0.25, 0, -55],
  [0.45, 35, -90],
  [0.66, 90, -90], // de lado: aqui a frente some e o verso aparece
  [1, 180, -90],
];
/** "Levantar" a carta de leve (só no voo até o cantinho). */
const LIFT = [1, 1.06, 1.04, 1, 1];

export interface TurnKeyframes {
  flip: Keyframe[];
  front: Keyframe[];
  back: Keyframe[];
}

/**
 * Carta (em pé) ⇄ tela (deitada). `box` é a caixa onde a carta mora agora (layout final); a
 * frente tem o tamanho de `card` e o verso o de `stream`, ambos centralizados em `box`.
 * Tocada para frente = carta → tela; de trás para frente (`direction: 'reverse'`) = tela → carta.
 */
export function turnKeyframes(card: Box, stream: Box, box: Box, lift = false): TurnKeyframes {
  const bc = center(box);
  const cc = center(card);
  const sc = center(stream);
  const from = { x: cc.x - bc.x, y: cc.y - bc.y };
  const to = { x: sc.x - bc.x, y: sc.y - bc.y };
  // Tamanho no meio da virada (quando está de lado): metade do caminho entre a carta deitada
  // e a tela — a frente cresce até ele e o verso sai dele, então nada "pula".
  const [cw, ch, sw, sh] = [card.w, card.h, stream.w, stream.h].map((n) => Math.max(1, n)) as [
    number,
    number,
    number,
    number,
  ];
  const midW = (ch + sw) / 2;
  const midH = (cw + sh) / 2;
  const frontMid = `scale(${r4(midH / cw)}, ${r4(midW / ch)})`; // a frente está girada
  const backMid = `${BACK_BASE} scale(${r4(midW / sw)}, ${r4(midH / sh)})`;
  const flip = STEPS.map(([o, ry, rz], i) => {
    const x = from.x + (to.x - from.x) * o;
    const y = from.y + (to.y - from.y) * o;
    const s = lift ? (LIFT[i] ?? 1) : 1;
    return {
      offset: o,
      transform: `translate(${r2(x)}px, ${r2(y)}px) scale(${s}) rotateY(${ry}deg) rotate(${rz}deg)`,
    };
  });
  const front: Keyframe[] = [
    { offset: 0, transform: 'scale(1, 1)' },
    { offset: 0.45, transform: 'scale(1, 1)' },
    { offset: 0.66, transform: frontMid },
    { offset: 1, transform: frontMid },
  ];
  const back: Keyframe[] = [
    { offset: 0, transform: backMid },
    { offset: 0.66, transform: backMid },
    { offset: 1, transform: `${BACK_BASE} scale(1, 1)` },
  ];
  return { flip, front, back };
}

/** As outras cartas: de onde estavam até o lugar novo (posição e tamanho). */
export function slideKeyframes(from: Box, to: Box): Keyframe[] {
  return [
    {
      transformOrigin: '0 0',
      transform: `translate(${r2(from.x - to.x)}px, ${r2(from.y - to.y)}px) scale(${r4(from.w / to.w)}, ${r4(from.h / to.h)})`,
    },
    { transformOrigin: '0 0', transform: 'none' },
  ];
}

export function sameBox(a: Box, b: Box): boolean {
  return (
    Math.abs(a.x - b.x) < 1 &&
    Math.abs(a.y - b.y) < 1 &&
    Math.abs(a.w - b.w) < 1 &&
    Math.abs(a.h - b.h) < 1
  );
}

/**
 * Posição do elemento no conteúdo de `root` (somando os `offset*` até ele): não muda quando a
 * sala rola nem quando há uma animação passando por cima (offsets ignoram transformações).
 */
export function layoutBox(el: HTMLElement, root: Element | null): Box {
  let x = 0;
  let y = 0;
  let cur: HTMLElement | null = el;
  while (cur && cur !== root) {
    x += cur.offsetLeft;
    y += cur.offsetTop;
    const parent: Element | null = cur.offsetParent;
    if (!(parent instanceof HTMLElement)) break;
    cur = parent;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

/** Efeitos de animação desligados no Windows (ou sem suporte, como nos testes): troca sem girar. */
/** 0.5.4: interruptor "Animações" dos Ajustes (Visual). Desligado = tudo troca na hora. */
let motionOff = false;
export function setMotionEnabled(on: boolean): void {
  motionOff = !on;
}

export function reducedMotion(): boolean {
  if (motionOff) return true;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function canAnimate(el: Element | null): el is HTMLElement {
  return !!el && typeof (el as HTMLElement).animate === 'function' && !reducedMotion();
}

/** Para as animações de um elemento (o estado "parado" fica com o CSS). */
export function stopAnimations(...els: (Element | null)[]): void {
  for (const el of els) {
    if (!el || typeof (el as HTMLElement).getAnimations !== 'function') continue;
    for (const a of (el as HTMLElement).getAnimations()) a.cancel();
  }
}

/** Dá à face um tamanho fixo, centralizada na caixa (durante a virada). */
export function sizeFace(el: HTMLElement, w: number, h: number, box: Box): void {
  el.style.inset = 'auto';
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  el.style.left = `${(box.w - w) / 2}px`;
  el.style.top = `${(box.h - h) / 2}px`;
}

export function clearFace(el: HTMLElement | null): void {
  if (!el) return;
  for (const k of ['inset', 'width', 'height', 'left', 'top'] as const) el.style.removeProperty(k);
}

/**
 * Memória compartilhada da mesa: onde cada carta (e a miniatura) estava no último desenho, e
 * o último quadro da sua tela (para a carta voltar mostrando ele).
 */
export interface MesaMotion {
  rects: Map<string, Box>;
  shareFrame: HTMLCanvasElement | null;
  /** 0.4.15: arrastando a borda de uma tela — as cartas acompanham na hora (sem deslizar). */
  resizing: boolean;
  /**
   * 0.5.4: o que mudou neste desenho (lido pelas cartas, limpo pela sala depois):
   * 'deal' = acabei de entrar (distribuir), 'members' = alguém entrou/saiu, 'tuck' = recolher
   * ou mostrar cartas.
   */
  cue: MotionCue;
  /** 0.5.4: quais posições guardadas eram cartas pequenas (faixa de cartas recolhidas). */
  small: Set<string>;
}

export type MotionCue = 'deal' | 'members' | 'tuck' | null;

export function createMesaMotion(): MesaMotion {
  return { rects: new Map(), small: new Set(), shareFrame: null, resizing: false, cue: null };
}

// ── 0.5.4 (Etapa 5.15): distribuir, viajar com giro e sair ──────────────────

/** Distribuir: cada carta leva ~0,8 s, uma depois da outra (0,19 s). */
export const DEAL_MS = 820;
export const DEAL_GAP = 190;
/** Alguém entrou/saiu: as outras deslizam com meio giro rápido. */
export const MOVE_MS = 600;
/** Recolher/mostrar: voam com uma volta inteira, um pouco escalonadas. */
export const TUCK_MS = 750;
export const TUCK_GAP = 80;
/** Carta saindo da mesa. */
export const LEAVE_MS = 600;
/** Carta recolhida ↔ miniatura da minha tela (curva, cresce, um giro). */
export const TRAVEL_MS = 1100;
export const TRAVEL_EASE = 'cubic-bezier(.45,.05,.25,1)';
export const FLY_EASE = 'cubic-bezier(.2,.8,.2,1)';
/** Tamanho da carta "de viagem" no meio do caminho. */
export const TRAVEL_CARD = { w: 128, h: 154 };

const tf = (x: number, y: number, s: number | [number, number], ry: number, rz: number) => {
  const [sx, sy] = typeof s === 'number' ? [s, s] : s;
  return `perspective(1200px) translate(${r2(x)}px, ${r2(y)}px) scale(${r4(sx)}, ${r4(sy)}) rotateY(${ry}deg) rotate(${rz}deg)`;
};

/** Carta saindo do monte (centro da mesa), virando de frente até o lugar dela. */
export function dealKeyframes(deck: { x: number; y: number }, to: Box): Keyframe[] {
  const c = center(to);
  const dx = deck.x - c.x;
  const dy = deck.y - c.y;
  return [
    { offset: 0, transformOrigin: '50% 50%', transform: tf(dx, dy, 0.9, 180, 0) },
    {
      offset: 0.55,
      transformOrigin: '50% 50%',
      transform: tf(dx * 0.3, dy * 0.3 - 30, 0.95, 90, -6),
    },
    { offset: 1, transformOrigin: '50% 50%', transform: tf(0, 0, 1, 0, 0) },
  ];
}

/**
 * De onde estava até o lugar novo, com giro: 'half' = meio giro rápido (alguém entrou/saiu),
 * 'full' = volta inteira (recolher/mostrar). Gira em volta do centro.
 */
export function travelKeyframes(from: Box, to: Box, spin: 'half' | 'full'): Keyframe[] {
  const a = center(from);
  const b = center(to);
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const s0: [number, number] = [from.w / to.w, from.h / to.h];
  const sm: [number, number] = [(s0[0] + 1) / 2, (s0[1] + 1) / 2];
  const full = spin === 'full';
  return [
    { offset: 0, transformOrigin: '50% 50%', transform: tf(dx, dy, s0, 0, 0) },
    {
      offset: 0.5,
      transformOrigin: '50% 50%',
      transform: tf(dx / 2, dy / 2 - (full ? 30 : 10), sm, full ? 180 : 90, full ? -8 : 0),
    },
    { offset: 1, transformOrigin: '50% 50%', transform: tf(0, 0, 1, full ? 360 : 0, 0) },
  ];
}

/** Carta saindo: vira de lado e sai voando para cima, sumindo. */
export function leaveKeyframes(): Keyframe[] {
  return [
    { offset: 0, opacity: 1, transformOrigin: '50% 50%', transform: tf(0, 0, 1, 0, 0) },
    { offset: 0.45, opacity: 1, transformOrigin: '50% 50%', transform: tf(0, -14, 1, 90, 0) },
    { offset: 1, opacity: 0, transformOrigin: '50% 50%', transform: tf(40, -60, 0.7, 90, 12) },
  ];
}

/**
 * Carta recolhida ↔ miniatura: um caminho em curva (desce um pouco pela mesa), crescendo até o
 * tamanho de uma carta no meio, uma volta inteira, e encolhendo até o destino — onde some
 * enquanto o destino aparece. A carta de viagem fica centrada no destino (`to`).
 */
export function arcKeyframes(from: Box, to: Box, card = TRAVEL_CARD): Keyframe[] {
  const a = center(from);
  const b = center(to);
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const s0 = Math.min(from.w / card.w, from.h / card.h);
  const s1 = Math.min(to.w / card.w, to.h / card.h);
  return [
    { offset: 0, opacity: 0.4, transform: tf(dx, dy, s0, 0, 0) },
    { offset: 0.12, opacity: 1, transform: tf(dx * 0.9, dy * 0.9 + 30, (s0 + 1) / 2, 30, -3) },
    { offset: 0.5, opacity: 1, transform: tf(dx / 2, dy / 2 + 110, 1, 180, -10) },
    { offset: 0.85, opacity: 1, transform: tf(0, 0, s1, 360, 0) },
    { offset: 1, opacity: 0, transform: tf(0, 0, s1, 360, 0) },
  ];
}

/** O destino aparece no fim da viagem (some até 80% e surge até o fim). */
export const APPEAR_LATE: Keyframe[] = [
  { offset: 0, opacity: 0 },
  { offset: 0.8, opacity: 0 },
  { offset: 1, opacity: 1 },
];

/** Posição de uma carta entre as irmãs (para escalonar a distribuição). */
export function seatIndex(el: HTMLElement): number {
  const parent = el.parentElement;
  if (!parent) return 0;
  return Array.from(parent.querySelectorAll(':scope > [data-seat-id]')).indexOf(el);
}

/** 0.5.4: marca o que mudou neste desenho (null = nada especial). */
export function applyCue(motion: MesaMotion, cue: MotionCue): void {
  motion.cue = cue;
}

export function setResizing(motion: MesaMotion, on: boolean): void {
  motion.resizing = on;
}

/** Tamanho mínimo da tela na mesa (px de largura). */
export const MIN_STREAM_W = 240;

/** Qual borda está embaixo do mouse: direita, de baixo ou o canto (12 px de tolerância). */
export function resizeEdge(r: DOMRect, x: number, y: number): '' | 'ew' | 'ns' | 'nwse' {
  const right = x <= r.right && r.right - x < 12 && y >= r.top && y <= r.bottom;
  const bottom = y <= r.bottom && r.bottom - y < 12 && x >= r.left && x <= r.right;
  return right && bottom ? 'nwse' : right ? 'ew' : bottom ? 'ns' : '';
}

/** Nova largura arrastando (formato 16:9 sempre), entre o mínimo e a largura da mesa. */
export function resizedWidth(
  mode: 'ew' | 'ns' | 'nwse',
  startW: number,
  dx: number,
  dy: number,
  maxW: number,
): number {
  const byY = startW + (dy * 16) / 9;
  const byX = startW + dx;
  const w =
    mode === 'ew' ? byX : mode === 'ns' ? byY : Math.abs(dx) >= Math.abs((dy * 16) / 9) ? byX : byY;
  return Math.round(Math.max(MIN_STREAM_W, Math.min(Math.max(MIN_STREAM_W, maxW), w)));
}

export const MesaMotionContext = createContext<MesaMotion>(createMesaMotion());

/** Guarda onde cada carta (`[data-seat-id]`) e a miniatura da sua tela estão agora. */
export function measureMesa(root: HTMLElement | null, motion: MesaMotion): void {
  if (!root) return;
  motion.rects.clear();
  motion.small.clear();
  for (const el of root.querySelectorAll<HTMLElement>('[data-seat-id]')) {
    const id = el.dataset.seatId;
    if (!id) continue;
    motion.rects.set(id, layoutBox(el, root));
    if (el.classList.contains('seat-mini')) motion.small.add(id);
  }
  const mini = root.querySelector<HTMLElement>('.my-share-mini');
  if (mini) motion.rects.set(MINI_KEY, layoutBox(mini, root));
  const empty = root.querySelector<HTMLElement>('.seat.empty');
  if (empty) motion.rects.set(EMPTY_KEY, layoutBox(empty, root));
}

/** O "Lugar livre" também desliza quando a mesa muda (em vez de pular para o lugar novo). */
export function slideEmptySeat(root: HTMLElement | null, motion: MesaMotion): void {
  const el = root?.querySelector<HTMLElement>('.seat.empty');
  const before = motion.rects.get(EMPTY_KEY);
  if (!root || !el || !before) return;
  const now = layoutBox(el, root);
  if (sameBox(before, now) || !canAnimate(el)) return;
  el.animate(slideKeyframes(before, now), { duration: SLIDE_MS, easing: SLIDE_EASE });
}

/** Copia o quadro atual da sua tela (pequeno) para a carta poder voltar mostrando ele. */
export function keepShareFrame(motion: MesaMotion, video: HTMLVideoElement | null): void {
  if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;
  const c = motion.shareFrame ?? document.createElement('canvas');
  c.width = 320;
  c.height = Math.max(1, Math.round((320 * video.videoHeight) / video.videoWidth));
  try {
    c.getContext('2d')?.drawImage(video, 0, 0, c.width, c.height);
    motion.shareFrame = c;
  } catch {
    // quadro indisponível: fica o anterior
  }
}

function center(b: Box) {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}
function r2(n: number) {
  return Math.round(n * 100) / 100;
}
function r4(n: number) {
  return Math.round(n * 10000) / 10000;
}

/**
 * 0.5.4: fecha uma janela por cima (Ajustes, avisos) com um leve encolher e esmaecer; sem
 * animações, fecha na hora.
 */
export function closeAnimated(el: HTMLElement | null, done: () => void): void {
  if (!canAnimate(el)) {
    done();
    return;
  }
  const card = el.querySelector<HTMLElement>('.picker-card');
  el.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 160,
    easing: 'ease-in',
    fill: 'forwards',
  });
  const a = (card ?? el).animate(
    [
      { transform: 'none', opacity: 1 },
      { transform: 'scale(0.96) translateY(4px)', opacity: 0 },
    ],
    { duration: 160, easing: 'ease-in', fill: 'forwards' },
  );
  let called = false;
  const finish = () => {
    if (called) return;
    called = true;
    done();
  };
  a.onfinish = finish;
  setTimeout(finish, 260);
}
