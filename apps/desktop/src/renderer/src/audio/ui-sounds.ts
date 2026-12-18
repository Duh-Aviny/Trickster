import type { NetSnapshot } from '@tf/protocol';
import clique from '../assets/sounds/clique.wav';
import entrou from '../assets/sounds/entrou.wav';
import erro from '../assets/sounds/erro.wav';
import fecharJanela from '../assets/sounds/fechar-janela.wav';
import janela from '../assets/sounds/janela.wav';
import marcado from '../assets/sounds/marcado.wav';
import mensagem from '../assets/sounds/mensagem.wav';
import porta from '../assets/sounds/porta.wav';
import saiu from '../assets/sounds/saiu.wav';
import transmitir from '../assets/sounds/transmitir.wav';

/**
 * Sons do programa (D-105): gravações de um baralho.
 * Ligados por padrão, volume médio; sem som ao passar o mouse.
 * Com o programa minimizado só tocam "porta" e "transmitir" (o resto não faz sentido).
 */

export type UiSound =
  | 'clique'
  | 'janela'
  | 'fechar-janela'
  | 'porta'
  | 'entrou'
  | 'saiu'
  | 'transmitir'
  | 'erro'
  /** 0.5.0: mensagem nova no chat e "você foi marcado" (feitos do clique do baralho). */
  | 'mensagem'
  | 'marcado';

const URLS: Record<UiSound, string> = {
  clique,
  janela,
  'fechar-janela': fecharJanela,
  porta,
  entrou,
  saiu,
  transmitir,
  erro,
  mensagem,
  marcado,
};

/** Tocam mesmo com o programa minimizado. */
const ALWAYS: ReadonlySet<UiSound> = new Set<UiSound>([
  'porta',
  'transmitir',
  'mensagem',
  'marcado',
]);

let enabled = true;
let volume = 0.5;
/** Evita o mesmo som duas vezes seguidas (ex.: dois avisos no mesmo instante). */
const lastPlayed = new Map<UiSound, number>();

export function configureUiSounds(on: boolean, vol: number): void {
  enabled = on;
  volume = Math.max(0, Math.min(1, vol));
}

export function playUiSound(kind: UiSound, opts: { force?: boolean } = {}): void {
  if (!enabled && !opts.force) return;
  if (typeof document !== 'undefined' && document.hidden && !ALWAYS.has(kind)) return;
  const now = Date.now();
  if (now - (lastPlayed.get(kind) ?? 0) < 80) return;
  lastPlayed.set(kind, now);
  try {
    const a = new Audio(URLS[kind]);
    a.volume = volume;
    a.play()?.catch(() => {});
  } catch {
    // sem som desta vez
  }
}

/**
 * Sons que um retrato novo da sala pede, comparado ao anterior:
 * alguém bateu (dono), alguém entrou/saiu, alguém começou a transmitir.
 */
export function soundsForSnapshot(prev: NetSnapshot, next: NetSnapshot): UiSound[] {
  const out: UiSound[] = [];
  const prevKnocks = new Set(prev.knocks.map((k) => k.id));
  if (next.knocks.some((k) => !prevKnocks.has(k.id))) out.push('porta');

  const prevMembers = prev.room?.members ?? [];
  const nextMembers = next.room?.members ?? [];
  const wasIn = prev.room !== null;
  const isIn = next.room !== null;
  if (wasIn && isIn && prev.room?.name !== undefined) {
    const before = new Set(prevMembers.filter((m) => !m.isMe).map((m) => m.id));
    const after = new Set(nextMembers.filter((m) => !m.isMe).map((m) => m.id));
    if ([...after].some((id) => !before.has(id))) out.push('entrou');
    if ([...before].some((id) => !after.has(id))) out.push('saiu');
    const sharingBefore = new Set(prevMembers.filter((m) => m.sharing && !m.isMe).map((m) => m.id));
    if (nextMembers.some((m) => m.sharing && !m.isMe && !sharingBefore.has(m.id))) {
      out.push('transmitir');
    }
  } else if (!wasIn && isIn) {
    out.push('entrou');
  } else if (wasIn && !isIn) {
    out.push('saiu');
  }
  return out;
}
