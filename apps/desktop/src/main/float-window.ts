/**
 * Janela flutuante da transmissão (0.4.9, D-156…D-160).
 *
 * A interface abre a janelinha com `window.open('about:blank', 'tf-float')` e desenha o vídeo
 * dentro dela (o vídeo continua sendo o mesmo da conexão do app: nada novo pela rede).
 * Aqui o processo principal só: aceita esse único pedido de janela, deixa ela sempre por cima,
 * move/redimensiona quando a pessoa arrasta, guarda o lugar e o tamanho, aplica a
 * transparência e o formato da imagem. Qualquer outro pedido de janela continua bloqueado.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { BrowserWindow, BrowserWindowConstructorOptions, Rectangle } from 'electron';
import type { Logger } from './logger';

/** Nome do único pedido de janela aceito (window.open). */
export const FLOAT_FRAME_NAME = 'tf-float';
export const FLOAT_DEFAULT = { width: 480, height: 270 };
export const FLOAT_MIN = { width: 240, height: 135 };
const MARGIN = 24;
/** Quanto da janela precisa estar dentro de uma tela para o lugar guardado valer. */
const MIN_VISIBLE = 80;

export interface DisplayArea {
  id: number;
  workArea: Rectangle;
}

/** O pedido de janela é o da janela flutuante? (nada de endereços, só a página em branco). */
export function isFloatRequest(url: string, frameName: string): boolean {
  return url === 'about:blank' && frameName === FLOAT_FRAME_NAME;
}

function overlap(a: Rectangle, b: Rectangle): { w: number; h: number } {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return { w: Math.max(0, w), h: Math.max(0, h) };
}

/**
 * Onde abrir: o lugar guardado, se ainda couber numa das telas (monitor desligado → não);
 * senão, canto de baixo à direita da tela principal.
 */
export function fitBounds(
  saved: Rectangle | null,
  displays: readonly DisplayArea[],
  primary: DisplayArea,
): Rectangle {
  if (saved) {
    const width = Math.max(FLOAT_MIN.width, Math.round(saved.width));
    const height = Math.max(FLOAT_MIN.height, Math.round(saved.height));
    const rect = { x: Math.round(saved.x), y: Math.round(saved.y), width, height };
    const home = displays.find((d) => {
      const o = overlap(rect, d.workArea);
      return o.w >= Math.min(MIN_VISIBLE, width) && o.h >= Math.min(MIN_VISIBLE, height);
    });
    if (home) {
      // Não maior que a tela onde está.
      const wa = home.workArea;
      return { ...rect, width: Math.min(width, wa.width), height: Math.min(height, wa.height) };
    }
  }
  const wa = primary.workArea;
  const width = Math.min(FLOAT_DEFAULT.width, wa.width);
  const height = Math.min(FLOAT_DEFAULT.height, wa.height);
  return {
    x: wa.x + wa.width - width - MARGIN,
    y: wa.y + wa.height - height - MARGIN,
    width,
    height,
  };
}

/** Novo tamanho pelo cantinho: a largura muda e a altura acompanha o formato da imagem. */
export function resizeKeepingAspect(
  width: number,
  dx: number,
  ratio: number,
  maxWidth: number,
): { width: number; height: number } {
  const minW = Math.max(FLOAT_MIN.width, Math.ceil(FLOAT_MIN.height * ratio));
  const w = Math.round(Math.max(minW, Math.min(maxWidth, width + dx)));
  return { width: w, height: Math.round(w / ratio) };
}

/** Lê o lugar guardado (arquivo estragado ou ausente = nenhum). */
export function readSavedBounds(file: string): Rectangle | null {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<Rectangle>;
    const nums = [raw.x, raw.y, raw.width, raw.height];
    if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
    return {
      x: raw.x as number,
      y: raw.y as number,
      width: raw.width as number,
      height: raw.height as number,
    };
  } catch {
    return null;
  }
}

export interface FloatHost {
  /** Telas do computador agora (Electron `screen`). */
  displays(): DisplayArea[];
  primary(): DisplayArea;
  /** Janela principal (para não deixar a transmissão "dormir" com ela minimizada). */
  main(): BrowserWindow | null;
  /** 0.5.3: recalcula se a janela principal pode "dormir" (flutuante e telas separadas). */
  throttle?(): void;
}

export class FloatWindowManager {
  private win: BrowserWindow | null = null;
  private ratio = 16 / 9;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly file: string,
    private readonly host: FloatHost,
    private readonly log: Logger,
  ) {}

  get window(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null;
  }

  /** Opções da janela criada pelo window.open (lugar guardado, sem moldura do Windows). */
  options(): BrowserWindowConstructorOptions {
    const b = fitBounds(readSavedBounds(this.file), this.host.displays(), this.host.primary());
    return {
      ...b,
      minWidth: FLOAT_MIN.width,
      minHeight: FLOAT_MIN.height,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      backgroundColor: '#120b0f',
      title: 'Trickster — janela flutuante',
      show: true,
    };
  }

  /** Chamado quando a janela nasce (did-create-window). */
  attach(win: BrowserWindow): void {
    this.win?.destroy();
    this.win = win;
    // "screen-saver" = acima até da barra de tarefas e de jogos em janela sem bordas.
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces?.(true);
    win.setAspectRatio(this.ratio);
    win.setMenu?.(null);
    win.on('page-title-updated', (e) => e.preventDefault());
    const remember = () => this.scheduleSave();
    win.on('moved', remember);
    win.on('resized', remember);
    win.on('move', remember);
    win.on('resize', remember);
    win.on('close', () => this.saveNow());
    win.on('closed', () => {
      if (this.win === win) this.win = null;
      this.setThrottle(true);
    });
    // Com a janelinha aberta, a janela principal pode ficar minimizada sem a transmissão
    // "dormir" (o Chromium economiza páginas escondidas).
    this.setThrottle(false);
    const main = this.host.main();
    main?.once('closed', () => {
      if (!win.isDestroyed()) win.destroy();
    });
    this.log.info('Janela flutuante aberta', { bounds: win.getBounds() });
  }

  /** Arrastar pela imagem move a janela (0.5.3: sem encaixe nas bordas — isso é da Tela separada). */
  moveBy(dx: number, dy: number): void {
    const w = this.window;
    if (!w || (dx === 0 && dy === 0)) return;
    const [x, y] = w.getPosition();
    w.setPosition(Math.round((x ?? 0) + dx), Math.round((y ?? 0) + dy));
  }

  resizeBy(dx: number): void {
    const w = this.window;
    if (!w || dx === 0) return;
    const b = w.getBounds();
    const area = this.displayFor(b).workArea;
    const size = resizeKeepingAspect(b.width, dx, this.ratio, area.width);
    w.setBounds({ x: b.x, y: b.y, ...size });
  }

  setOpacity(value: number): void {
    this.window?.setOpacity(Math.min(1, Math.max(0.4, value)));
  }

  setAspect(ratio: number): void {
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    this.ratio = ratio;
    const w = this.window;
    if (!w) return;
    w.setAspectRatio(ratio);
    const b = w.getBounds();
    const size = resizeKeepingAspect(b.width, 0, ratio, this.displayFor(b).workArea.width);
    if (size.height !== b.height || size.width !== b.width)
      w.setBounds({ x: b.x, y: b.y, ...size });
  }

  close(): void {
    const w = this.window;
    if (w) w.destroy();
    this.win = null;
  }

  private displayFor(b: Rectangle): DisplayArea {
    let best = this.host.primary();
    let bestArea = 0;
    for (const d of this.host.displays()) {
      const o = overlap(b, d.workArea);
      if (o.w * o.h > bestArea) {
        best = d;
        bestArea = o.w * o.h;
      }
    }
    return best;
  }

  private setThrottle(on: boolean): void {
    if (this.host.throttle) {
      this.host.throttle();
      return;
    }
    const main = this.host.main();
    if (main && !main.isDestroyed()) main.webContents.setBackgroundThrottling(on);
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 400);
  }

  private saveNow(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const w = this.window;
    if (!w) return;
    try {
      writeFileSync(this.file, JSON.stringify(w.getBounds()));
    } catch (err) {
      this.log.warn('Não deu para guardar o lugar da janela flutuante', err);
    }
  }
}
