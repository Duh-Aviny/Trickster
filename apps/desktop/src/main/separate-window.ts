/**
 * Tela separada (0.5.3, D-200): a transmissão numa janela comum do Windows. Diferente da janela
 * flutuante, ela tem a moldura do próprio Windows — então encaixar nas bordas, Win + setas, os
 * layouts do Windows 11 (passando o mouse no maximizar), maximizar, minimizar, barra de tarefas
 * e Alt+Tab são todos do sistema, sem nada feito à mão. A barra de cima é desenhada no tema
 * do app com os 3 botões do Windows (igual à janela principal).
 *
 * A interface abre com `window.open('about:blank', 'tf-sep-<id>')` (uma por transmissão, até
 * 4) e desenha o vídeo dentro (o mesmo vídeo do app: nada novo pela rede).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { BrowserWindow, BrowserWindowConstructorOptions, Rectangle } from 'electron';
import type { Logger } from './logger';
import type { DisplayArea } from './float-window';

export const SEPARATE_PREFIX = 'tf-sep-';
export const SEPARATE_MAX = 4;
export const SEPARATE_DEFAULT = { width: 960, height: 572 };
export const SEPARATE_MIN = { width: 360, height: 240 };
/** Cada janela nova abre um pouco deslocada da anterior (para não ficarem uma em cima da outra). */
const CASCADE = 32;
const MIN_VISIBLE = 80;

/** É o pedido de uma Tela separada? (só a página em branco com o nome certo). */
export function isSeparateRequest(url: string, frameName: string): boolean {
  return url === 'about:blank' && /^tf-sep-[a-f0-9]{8,64}$/.test(frameName);
}

export interface SavedSeparate {
  bounds: Rectangle;
  maximized: boolean;
}

/** Lê o lugar guardado (estragado ou ausente = nenhum). */
export function readSavedSeparate(file: string): SavedSeparate | null {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as {
      bounds?: Partial<Rectangle>;
      maximized?: unknown;
    };
    const b = raw.bounds ?? {};
    const nums = [b.x, b.y, b.width, b.height];
    if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
    return {
      bounds: {
        x: b.x as number,
        y: b.y as number,
        width: b.width as number,
        height: b.height as number,
      },
      maximized: raw.maximized === true,
    };
  } catch {
    return null;
  }
}

function overlap(a: Rectangle, b: Rectangle): { w: number; h: number } {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return { w: Math.max(0, w), h: Math.max(0, h) };
}

/**
 * Onde abrir: o último lugar (se ainda estiver numa tela ligada), deslocado para cada janela já
 * aberta; senão, no meio da tela principal.
 */
export function separateBounds(
  saved: Rectangle | null,
  open: number,
  displays: readonly DisplayArea[],
  primary: DisplayArea,
): Rectangle {
  const shift = open * CASCADE;
  if (saved) {
    const width = Math.max(SEPARATE_MIN.width, Math.round(saved.width));
    const height = Math.max(SEPARATE_MIN.height, Math.round(saved.height));
    const rect = { x: Math.round(saved.x) + shift, y: Math.round(saved.y) + shift, width, height };
    const home = displays.find((d) => {
      const o = overlap(rect, d.workArea);
      return o.w >= Math.min(MIN_VISIBLE, width) && o.h >= Math.min(MIN_VISIBLE, height);
    });
    if (home) {
      const wa = home.workArea;
      return { ...rect, width: Math.min(width, wa.width), height: Math.min(height, wa.height) };
    }
  }
  const wa = primary.workArea;
  const width = Math.min(SEPARATE_DEFAULT.width, wa.width);
  const height = Math.min(SEPARATE_DEFAULT.height, wa.height);
  return {
    x: wa.x + Math.round((wa.width - width) / 2) + shift,
    y: wa.y + Math.round((wa.height - height) / 2) + shift,
    width,
    height,
  };
}

export interface SeparateHost {
  displays(): DisplayArea[];
  primary(): DisplayArea;
  main(): BrowserWindow | null;
  /** Recalcula se a janela principal pode "dormir". */
  throttle(): void;
  /** Barra de cima: cor, cor dos botões do Windows e altura (as mesmas da janela principal). */
  titleBar: { color: string; symbolColor: string; height: number };
  icon?: string;
}

export class SeparateWindowManager {
  private readonly wins = new Map<string, BrowserWindow>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** Se a próxima janela deve abrir maximizada (lida na hora de abrir). */
  private pendingMax = false;

  constructor(
    private readonly file: string,
    private readonly host: SeparateHost,
    private readonly log: Logger,
  ) {}

  get count(): number {
    return [...this.wins.values()].filter((w) => !w.isDestroyed()).length;
  }

  /** Pode abrir mais uma? */
  canOpen(frameName: string): boolean {
    return this.wins.has(frameName) || this.count < SEPARATE_MAX;
  }

  /** Opções da janela criada pelo window.open: moldura do Windows com a barra no tema. */
  options(): BrowserWindowConstructorOptions {
    const saved = readSavedSeparate(this.file);
    this.pendingMax = saved?.maximized === true && this.count === 0;
    const b = separateBounds(
      saved?.bounds ?? null,
      this.count,
      this.host.displays(),
      this.host.primary(),
    );
    return {
      ...b,
      minWidth: SEPARATE_MIN.width,
      minHeight: SEPARATE_MIN.height,
      // Moldura do Windows (encaixe nativo); a barra é desenhada pela página e os botões
      // continuam sendo os do sistema, recoloridos.
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...this.host.titleBar },
      resizable: true,
      minimizable: true,
      maximizable: true,
      fullscreenable: true,
      skipTaskbar: false,
      alwaysOnTop: false,
      autoHideMenuBar: true,
      backgroundColor: '#0a0709',
      title: 'Trickster — tela separada',
      ...(this.host.icon ? { icon: this.host.icon } : {}),
      show: true,
    };
  }

  /** Chamado quando a janela nasce (did-create-window). */
  attach(win: BrowserWindow, frameName: string): void {
    const old = this.wins.get(frameName);
    if (old && !old.isDestroyed()) old.destroy();
    this.wins.set(frameName, win);
    win.setMenu?.(null);
    if (this.pendingMax) win.maximize();
    this.pendingMax = false;
    const remember = () => this.scheduleSave(win);
    win.on('moved', remember);
    win.on('resized', remember);
    win.on('maximize', remember);
    win.on('unmaximize', remember);
    win.on('close', () => this.saveNow(win));
    win.on('closed', () => {
      if (this.wins.get(frameName) === win) this.wins.delete(frameName);
      this.host.throttle();
    });
    this.host.main()?.once('closed', () => {
      if (!win.isDestroyed()) win.destroy();
    });
    this.host.throttle();
    this.log.info('Tela separada aberta', { abertas: this.count });
  }

  close(): void {
    for (const w of this.wins.values()) if (!w.isDestroyed()) w.destroy();
    this.wins.clear();
  }

  private scheduleSave(win: BrowserWindow): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(win), 400);
  }

  private saveNow(win: BrowserWindow): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (win.isDestroyed()) return;
    try {
      // Maximizada: guarda o tamanho "normal" (para desmaximizar no lugar certo depois).
      const data: SavedSeparate = {
        bounds: win.isMaximized() ? win.getNormalBounds() : win.getBounds(),
        maximized: win.isMaximized(),
      };
      writeFileSync(this.file, JSON.stringify(data));
    } catch (err) {
      this.log.warn('Não deu para guardar o lugar da tela separada', err);
    }
  }
}
