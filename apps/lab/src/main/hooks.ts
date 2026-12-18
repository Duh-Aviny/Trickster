import type { LabEvent } from './contract';
import type { InputDriver } from './input';
import {
  LLKHF_INJECTED,
  LLMHF_INJECTED,
  TF_EXTRA_INFO,
  WH_KEYBOARD_LL,
  WH_MOUSE_LL,
  WM,
  loadWin32,
  win32LoadError,
  type Win32,
} from './win32';

/**
 * Teste 4 — "Quem mexeu?": ganchos de baixo nível do Windows que dizem se cada tecla
 * ou movimento veio de um dispositivo físico ou foi injetado por programa.
 * Base da prioridade do dono (pausa de 1,5 s) e da tecla de emergência (Ctrl+Alt+Espaço).
 *
 * Privacidade: nenhuma tecla é guardada. Só é informado o código da tecla para o teste
 * e se ela foi física ou injetada. Os ganchos ficam ativos apenas durante o teste.
 */

const VK = {
  CONTROL: 0x11,
  MENU: 0x12,
  SPACE: 0x20,
  LCONTROL: 0xa2,
  RCONTROL: 0xa3,
  LMENU: 0xa4,
  RMENU: 0xa5,
};
const isCtrl = (vk: number) => vk === VK.CONTROL || vk === VK.LCONTROL || vk === VK.RCONTROL;
const isAlt = (vk: number) => vk === VK.MENU || vk === VK.LMENU || vk === VK.RMENU;

export class HookMonitor {
  private kbHook: unknown = null;
  private mouseHook: unknown = null;
  private kbCb: unknown = null;
  private mouseCb: unknown = null;
  private physicalDown = new Set<number>();
  private injectedDown = new Set<number>();
  private mouseCounts = { injected: 0, physical: 0 };
  private flushTimer: NodeJS.Timeout | null = null;
  lastPhysicalInputAt = 0;

  constructor(
    private readonly w: Win32,
    private readonly emit: (e: LabEvent) => void,
  ) {}

  get running(): boolean {
    return this.kbHook !== null;
  }

  start(): { ok: boolean; error?: string } {
    if (this.running) return { ok: true };
    const { koffi } = this.w;
    const hmod = this.w.GetModuleHandleW(null);

    this.kbCb = koffi.register((nCode: number, wParam: unknown, lParam: unknown) => {
      try {
        if (nCode >= 0) this.onKey(Number(wParam), lParam);
      } catch {
        /* nunca pode travar o gancho */
      }
      return this.w.CallNextHookEx(null, nCode, wParam, lParam);
    }, koffi.pointer(this.w.HookProc));

    this.mouseCb = koffi.register((nCode: number, wParam: unknown, lParam: unknown) => {
      try {
        if (nCode >= 0) this.onMouse(Number(wParam), lParam);
      } catch {
        /* idem */
      }
      return this.w.CallNextHookEx(null, nCode, wParam, lParam);
    }, koffi.pointer(this.w.HookProc));

    this.kbHook = this.w.SetWindowsHookExW(WH_KEYBOARD_LL, this.kbCb, hmod, 0);
    this.mouseHook = this.w.SetWindowsHookExW(WH_MOUSE_LL, this.mouseCb, hmod, 0);
    if (!this.kbHook || !this.mouseHook) {
      this.stop();
      return { ok: false, error: 'SetWindowsHookExW falhou' };
    }
    this.flushTimer = setInterval(() => this.flushMouse(), 150);
    return { ok: true };
  }

  stop(): void {
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = null;
    const { koffi } = this.w;
    if (this.kbHook) this.w.UnhookWindowsHookEx(this.kbHook);
    if (this.mouseHook) this.w.UnhookWindowsHookEx(this.mouseHook);
    this.kbHook = null;
    this.mouseHook = null;
    if (this.kbCb) koffi.unregister(this.kbCb);
    if (this.mouseCb) koffi.unregister(this.mouseCb);
    this.kbCb = null;
    this.mouseCb = null;
    this.physicalDown.clear();
    this.injectedDown.clear();
  }

  private onKey(msg: number, lParam: unknown): void {
    const k = this.w.koffi.decode(lParam, this.w.KBDLLHOOKSTRUCT) as {
      vkCode: number;
      flags: number;
      dwExtraInfo: number | bigint;
    };
    const injected = (k.flags & LLKHF_INJECTED) !== 0;
    const tagged = Number(k.dwExtraInfo) === TF_EXTRA_INFO;
    const down = msg === WM.KEYDOWN || msg === WM.SYSKEYDOWN;
    const set = injected ? this.injectedDown : this.physicalDown;
    if (down) set.add(k.vkCode);
    else set.delete(k.vkCode);
    if (!injected) this.lastPhysicalInputAt = Date.now();

    if (down && k.vkCode === VK.SPACE) {
      const s = [...set];
      if (s.some(isCtrl) && s.some(isAlt)) this.emit({ kind: 'emergency', injected });
    }
    this.emit({ kind: 'hook-key', injected, tagged, vk: k.vkCode, down });
  }

  private onMouse(msg: number, lParam: unknown): void {
    const m = this.w.koffi.decode(lParam, this.w.MSLLHOOKSTRUCT) as { flags: number };
    const injected = (m.flags & LLMHF_INJECTED) !== 0;
    if (injected) this.mouseCounts.injected++;
    else {
      this.mouseCounts.physical++;
      this.lastPhysicalInputAt = Date.now();
    }
    void msg;
  }

  private flushMouse(): void {
    const { injected, physical } = this.mouseCounts;
    if (injected || physical) this.emit({ kind: 'hook-mouse', injected, physical });
    this.mouseCounts = { injected: 0, physical: 0 };
  }
}

export function createHookMonitor(emit: (e: LabEvent) => void): {
  monitor: HookMonitor | null;
  error: string | null;
} {
  const w = loadWin32();
  if (!w) return { monitor: null, error: win32LoadError() ?? 'indisponível' };
  return { monitor: new HookMonitor(w, emit), error: null };
}

/**
 * Simula um "controle remoto" mexendo o mouse em círculo dentro de uma área.
 * Se o dono mexer no mouse/teclado de verdade, pausa e só volta 1,5 s depois do último
 * movimento físico (D-037).
 */
export async function runPriorityLoop(
  driver: InputDriver,
  monitor: HookMonitor,
  center: { x: number; y: number },
  radius: number,
  seconds: number,
  pauseMs: number,
  emit: (e: LabEvent) => void,
) {
  const start = Date.now();
  const events: Array<{ state: string; t: number }> = [];
  let paused = false;
  let angle = 0;
  const mark = (state: 'running' | 'paused' | 'resumed' | 'finished') => {
    const t = Date.now() - start;
    events.push({ state, t });
    emit({ kind: 'priority', state, t });
  };
  mark('running');
  try {
    while (Date.now() - start < seconds * 1000) {
      const sincePhysical = Date.now() - monitor.lastPhysicalInputAt;
      if (sincePhysical < pauseMs) {
        if (!paused) {
          paused = true;
          mark('paused');
        }
      } else if (paused) {
        paused = false;
        mark('resumed');
      }
      if (!paused) {
        angle += 0.25;
        const x = center.x + Math.cos(angle) * radius;
        const y = center.y + Math.sin(angle) * radius;
        const p = driver.clientToPhysical(x, y);
        driver.moveToPhysical(p.x, p.y);
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  } catch (err) {
    mark('finished');
    return { ok: false, error: err instanceof Error ? err.message : String(err), events };
  }
  mark('finished');
  return { ok: true, events };
}
