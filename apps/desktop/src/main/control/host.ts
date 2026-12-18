import {
  CONTROL_MAX_EVENTS_PER_SECOND,
  CONTROL_REQUEST_TIMEOUT_MS,
  OWNER_PRIORITY_PAUSE_MS,
  type ControlEndReason,
  type ControlInput,
  type ControlState,
} from '@tf/protocol';
import { scanFor, type ScanKey } from './keymap';

/**
 * Etapa 6 — o "porteiro" do controle remoto, no PC de quem transmite.
 *
 * Só ele decide se um movimento/clique/tecla de quem controla vira entrada de verdade:
 * - precisa haver permissão ativa para AQUELA pessoa (mouse e/ou teclado separados);
 * - o dono mexeu no próprio mouse/teclado → pausa de 1,5 s (D-037), soltando o que estava
 *   apertado;
 * - atalho de emergência (Ctrl+Shift+Pause, só do teclado físico) → acaba na hora;
 * - acabou por qualquer motivo → solta todas as teclas e botões (nada fica preso);
 * - cliques em cima do botão "Retomar" da camada da borda são ignorados;
 * - enxurrada de eventos é cortada.
 *
 * Sem Windows aqui dentro: quem executa é o `InputBackend` (SendInput de verdade, ou o
 * de mentira dos testes). Coordenadas chegam de 0 a 1 dentro da tela transmitida.
 */

/** Retângulo em pixels físicos da tela. */
export interface PhysRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InputBackend {
  move(px: number, py: number): void;
  button(b: 0 | 1 | 2, down: boolean): void;
  wheel(dx: number, dy: number): void;
  key(k: ScanKey, down: boolean): void;
}

export interface ControlGrant {
  controllerId: string;
  name: string;
  mouse: boolean;
  keyboard: boolean;
}

export interface ControlHostDeps {
  /** A pessoa ainda está na sala (conectada). */
  isPresent?: (id: string) => boolean;
  /** null = este PC não executa entrada (fora do Windows, sem modo de teste). */
  backend: () => InputBackend | null;
  /** A tela transmitida agora (pixels físicos); null = não é a tela inteira. */
  screenRect: () => PhysRect | null;
  onState: (s: ControlState) => void;
  onCursor?: (x: number, y: number) => void;
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => () => void;
}

const CURSOR_EVERY_MS = 33;
/** Pedido que chegou pela sala vale por isto (30 s do pedido + folga). */
const REQUEST_TTL_MS = CONTROL_REQUEST_TIMEOUT_MS + 5_000;
const isRelease = (ev: ControlInput) => (ev.t === 'b' || ev.t === 'k') && !ev.d;

export function pointIn(rect: PhysRect, x: number, y: number): { px: number; py: number } {
  const px = rect.x + Math.round(x * Math.max(0, rect.width - 1));
  const py = rect.y + Math.round(y * Math.max(0, rect.height - 1));
  return { px, py };
}

const inside = (r: PhysRect, px: number, py: number) =>
  px >= r.x && py >= r.y && px < r.x + r.width && py < r.y + r.height;

export class ControlHost {
  private grantInfo: ControlGrant | null = null;
  private paused = false;
  private pausedUntil = 0;
  private cancelUnpause: (() => void) | null = null;
  private heldKeys = new Map<string, ScanKey>();
  private heldButtons = new Set<0 | 1 | 2>();
  private droppedDown = new Set<0 | 1 | 2>();
  private lastSeq = -1;
  private blocked: PhysRect | null = null;
  private windowStart = 0;
  private windowCount = 0;
  private lastCursorAt = 0;
  /** Pedidos que chegaram pela sala (o processo principal vê as mensagens, não a interface). */
  private requests = new Map<string, number>();

  constructor(private readonly deps: ControlHostDeps) {}

  /** Chegou um pedido de controle desta pessoa pela sala. */
  noteRequest(from: string): void {
    this.requests.set(from, this.now());
    if (this.requests.size > 20) {
      const old = [...this.requests].sort((a, b) => a[1] - b[1])[0];
      if (old) this.requests.delete(old[0]);
    }
  }

  /** A pessoa desistiu do pedido. */
  dropRequest(from: string): void {
    this.requests.delete(from);
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private schedule(fn: () => void, ms: number): () => void {
    if (this.deps.schedule) return this.deps.schedule(fn, ms);
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  }

  get active(): boolean {
    return this.grantInfo !== null;
  }

  state(reason?: ControlEndReason): ControlState {
    const g = this.grantInfo;
    return {
      active: g !== null,
      controllerId: g?.controllerId ?? null,
      name: g?.name ?? '',
      mouse: g?.mouse ?? false,
      keyboard: g?.keyboard ?? false,
      paused: g !== null && this.paused,
      ...(reason ? { reason } : {}),
    };
  }

  /** O dono aceitou. Recusa se não for a tela inteira, se já tem alguém ou se não dá aqui. */
  grant(g: ControlGrant): { ok: boolean; message?: string } {
    if (!g.mouse && !g.keyboard) return { ok: false, message: 'Escolha mouse e/ou teclado.' };
    if (!this.deps.backend()) {
      return { ok: false, message: 'O controle remoto só funciona no Windows.' };
    }
    if (!this.deps.screenRect()) {
      return {
        ok: false,
        message: 'Só dá para controlar quando a tela inteira é transmitida (não uma janela).',
      };
    }
    if (this.grantInfo && this.grantInfo.controllerId !== g.controllerId) {
      return { ok: false, message: 'Já tem alguém controlando a sua tela.' };
    }
    // Só libera para quem PEDIU (pela sala, há pouco) e continua na sala: a interface sozinha
    // não consegue liberar controle para ninguém.
    const asked = this.requests.get(g.controllerId);
    if (asked === undefined || this.now() - asked > REQUEST_TTL_MS) {
      return { ok: false, message: 'Esse pedido de controle não vale mais.' };
    }
    if (this.deps.isPresent && !this.deps.isPresent(g.controllerId)) {
      return { ok: false, message: 'Essa pessoa não está mais na sala.' };
    }
    this.requests.delete(g.controllerId);
    this.grantInfo = { ...g };
    this.paused = false;
    this.lastSeq = -1;
    this.droppedDown.clear();
    this.deps.onState(this.state());
    return { ok: true };
  }

  /** Acaba (por qualquer motivo) e solta tudo que estava apertado. */
  end(reason: ControlEndReason): void {
    if (!this.grantInfo) return;
    this.releaseAll();
    this.grantInfo = null;
    this.paused = false;
    this.cancelUnpause?.();
    this.cancelUnpause = null;
    this.blocked = null;
    this.deps.onState(this.state(reason));
  }

  /** Atalho de emergência apertado no teclado físico do dono. */
  emergency(): void {
    this.end('emergency');
  }

  /** O dono mexeu no próprio mouse/teclado: pausa (renova a cada movimento). */
  physical(): void {
    if (!this.grantInfo) return;
    this.pausedUntil = this.now() + OWNER_PRIORITY_PAUSE_MS;
    if (this.paused) return;
    this.paused = true;
    this.releaseAll();
    this.deps.onState(this.state());
    this.armUnpause(OWNER_PRIORITY_PAUSE_MS);
  }

  private armUnpause(ms: number): void {
    this.cancelUnpause?.();
    this.cancelUnpause = this.schedule(() => {
      this.cancelUnpause = null;
      if (!this.grantInfo || !this.paused) return;
      const left = this.pausedUntil - this.now();
      if (left > 0) {
        this.armUnpause(left);
        return;
      }
      this.paused = false;
      this.deps.onState(this.state());
    }, ms);
  }

  /** Onde fica o "Retomar" (pixels físicos): clique de quem controla ali não vale. */
  setBlocked(rect: PhysRect | null): void {
    this.blocked = rect;
  }

  /** Eventos que chegaram de `from`. Devolve quantos viraram entrada de verdade. */
  input(from: string, events: ControlInput[]): number {
    const g = this.grantInfo;
    if (!g || g.controllerId !== from || this.paused) return 0;
    const backend = this.deps.backend();
    const rect = this.deps.screenRect();
    if (!backend || !rect) return 0;
    const now = this.now();
    if (now - this.windowStart >= 1_000) {
      this.windowStart = now;
      this.windowCount = 0;
    }
    let applied = 0;
    for (const ev of events) {
      // Enxurrada: corta — mas soltar tecla/botão sempre passa (nada fica preso).
      if (this.windowCount >= CONTROL_MAX_EVENTS_PER_SECOND && !isRelease(ev)) continue;
      this.windowCount += 1;
      if (this.apply(ev, g, backend, rect, now)) applied += 1;
    }
    return applied;
  }

  private apply(
    ev: ControlInput,
    g: ControlGrant,
    backend: InputBackend,
    rect: PhysRect,
    now: number,
  ): boolean {
    switch (ev.t) {
      case 'm': {
        if (!g.mouse || ev.s <= this.lastSeq) return false;
        this.lastSeq = ev.s;
        const { px, py } = pointIn(rect, ev.x, ev.y);
        backend.move(px, py);
        this.cursor(ev.x, ev.y, now);
        return true;
      }
      case 'b': {
        if (!g.mouse) return false;
        const { px, py } = pointIn(rect, ev.x, ev.y);
        if (ev.d) {
          if (this.blocked && inside(this.blocked, px, py)) {
            this.droppedDown.add(ev.b);
            return false;
          }
          backend.move(px, py);
          backend.button(ev.b, true);
          this.heldButtons.add(ev.b);
        } else {
          if (this.droppedDown.delete(ev.b)) return false;
          if (!this.heldButtons.has(ev.b)) return false;
          backend.move(px, py);
          backend.button(ev.b, false);
          this.heldButtons.delete(ev.b);
        }
        this.cursor(ev.x, ev.y, now);
        return true;
      }
      case 'w': {
        if (!g.mouse || (ev.dx === 0 && ev.dy === 0)) return false;
        backend.wheel(ev.dx, ev.dy);
        return true;
      }
      case 'k': {
        if (!g.keyboard) return false;
        const k = scanFor(ev.c);
        if (!k) return false;
        if (ev.d) {
          backend.key(k, true);
          this.heldKeys.set(ev.c, k);
        } else {
          if (!this.heldKeys.has(ev.c)) return false;
          backend.key(k, false);
          this.heldKeys.delete(ev.c);
        }
        return true;
      }
    }
  }

  private cursor(x: number, y: number, now: number): void {
    if (now - this.lastCursorAt < CURSOR_EVERY_MS) return;
    this.lastCursorAt = now;
    this.deps.onCursor?.(x, y);
  }

  /** Solta todas as teclas e botões que quem controla deixou apertados. */
  private releaseAll(): void {
    const backend = this.deps.backend();
    if (backend) {
      for (const k of this.heldKeys.values()) backend.key(k, false);
      for (const b of this.heldButtons) backend.button(b, false);
    }
    this.heldKeys.clear();
    this.heldButtons.clear();
  }
}

/** Quem controla de mentira (testes): anota cada entrada. */
export class FakeInput implements InputBackend {
  readonly events: (
    | { t: 'move'; x: number; y: number }
    | { t: 'button'; b: number; down: boolean }
    | { t: 'wheel'; dx: number; dy: number }
    | { t: 'key'; scan: number; ext: boolean; down: boolean }
  )[] = [];

  move(x: number, y: number): void {
    this.events.push({ t: 'move', x, y });
  }
  button(b: 0 | 1 | 2, down: boolean): void {
    this.events.push({ t: 'button', b, down });
  }
  wheel(dx: number, dy: number): void {
    this.events.push({ t: 'wheel', dx, dy });
  }
  key(k: ScanKey, down: boolean): void {
    this.events.push({ t: 'key', scan: k.scan, ext: k.ext, down });
  }
}
