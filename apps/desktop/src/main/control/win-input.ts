/**
 * Etapa 6 — a parte que fala com o Windows (koffi → user32), só no PC de quem transmite:
 * - SendInput: move/clica/rola/digita (scancodes; validado no Laboratório, testes 3 e 4);
 * - ganchos de baixo nível: dizem se o DONO mexeu no mouse/teclado físico (pausa 1,5 s) e
 *   pegam o atalho de emergência Ctrl+Shift+Pause — só do teclado físico, nunca do injetado.
 *
 * Os ganchos ficam ligados SÓ enquanto alguém controla. Nenhuma tecla é guardada: só se
 * olha se foi física e se é o atalho de emergência.
 */
import type { InputBackend } from './host';
import type { ScanKey } from './keymap';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Fn = (...args: any[]) => any;

const INPUT_MOUSE = 0;
const INPUT_KEYBOARD = 1;
const MOUSEEVENTF = {
  MOVE: 0x0001,
  LEFTDOWN: 0x0002,
  LEFTUP: 0x0004,
  RIGHTDOWN: 0x0008,
  RIGHTUP: 0x0010,
  MIDDLEDOWN: 0x0020,
  MIDDLEUP: 0x0040,
  WHEEL: 0x0800,
  HWHEEL: 0x1000,
  VIRTUALDESK: 0x4000,
  ABSOLUTE: 0x8000,
} as const;
const KEYEVENTF = { EXTENDEDKEY: 0x0001, KEYUP: 0x0002, SCANCODE: 0x0008 } as const;
const SM = { X: 76, Y: 77, CX: 78, CY: 79 } as const;
const WH_KEYBOARD_LL = 13;
const WH_MOUSE_LL = 14;
const LLKHF_INJECTED = 0x10;
const LLMHF_INJECTED = 0x01;
const WM_KEYDOWN = 0x0100;
const WM_SYSKEYDOWN = 0x0104;
/** Marca de toda entrada injetada pelo Trickster ("TF" + 6). */
export const TF_EXTRA_INFO = 0x54460006;

const VK = {
  CANCEL: 0x03, // Ctrl+Pause vira "Break" no Windows
  PAUSE: 0x13,
  SHIFT: 0x10,
  LSHIFT: 0xa0,
  RSHIFT: 0xa1,
  CONTROL: 0x11,
  LCONTROL: 0xa2,
  RCONTROL: 0xa3,
} as const;
const isShift = (vk: number) => vk === VK.SHIFT || vk === VK.LSHIFT || vk === VK.RSHIFT;
const isCtrl = (vk: number) => vk === VK.CONTROL || vk === VK.LCONTROL || vk === VK.RCONTROL;

/** Atalho de emergência: Pause/Break com Ctrl e Shift físicos apertados. */
export function isEmergency(vk: number, physicalDown: Set<number>): boolean {
  if (vk !== VK.PAUSE && vk !== VK.CANCEL) return false;
  const held = [...physicalDown];
  return held.some(isCtrl) && held.some(isShift);
}

/** Pixel físico → coordenada absoluta do SendInput (0–65535 na área de todas as telas). */
export function toAbsolute(
  px: number,
  py: number,
  vs: { x: number; y: number; width: number; height: number },
): { dx: number; dy: number } {
  const clamp = (v: number) => Math.min(65535, Math.max(0, v));
  const nx = vs.width > 1 ? ((px - vs.x) * 65535) / (vs.width - 1) : 0;
  const ny = vs.height > 1 ? ((py - vs.y) * 65535) / (vs.height - 1) : 0;
  return { dx: Math.round(clamp(nx)), dy: Math.round(clamp(ny)) };
}

interface Bindings {
  koffi: any;
  INPUT: any;
  KBD: any;
  MSL: any;
  HookProc: any;
  SendInput: Fn;
  GetSystemMetrics: Fn;
  SetWindowsHookExW: Fn;
  UnhookWindowsHookEx: Fn;
  CallNextHookEx: Fn;
  GetModuleHandleW: Fn;
}

let cached: Bindings | null = null;
let failed = false;

function bind(): Bindings | null {
  if (process.platform !== 'win32' || failed) return cached;
  if (cached) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');
    const MOUSEINPUT = koffi.struct('TFC_MOUSEINPUT', {
      dx: 'int32_t',
      dy: 'int32_t',
      mouseData: 'uint32_t',
      dwFlags: 'uint32_t',
      time: 'uint32_t',
      dwExtraInfo: 'uintptr_t',
    });
    const KEYBDINPUT = koffi.struct('TFC_KEYBDINPUT', {
      wVk: 'uint16_t',
      wScan: 'uint16_t',
      dwFlags: 'uint32_t',
      time: 'uint32_t',
      dwExtraInfo: 'uintptr_t',
    });
    const HARDWAREINPUT = koffi.struct('TFC_HARDWAREINPUT', {
      uMsg: 'uint32_t',
      wParamL: 'uint16_t',
      wParamH: 'uint16_t',
    });
    const INPUT = koffi.struct('TFC_INPUT', {
      type: 'uint32_t',
      u: koffi.union('TFC_INPUT_UNION', { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT }),
    });
    const POINT = koffi.struct('TFC_POINT', { x: 'int32_t', y: 'int32_t' });
    const KBD = koffi.struct('TFC_KBDLLHOOKSTRUCT', {
      vkCode: 'uint32_t',
      scanCode: 'uint32_t',
      flags: 'uint32_t',
      time: 'uint32_t',
      dwExtraInfo: 'uintptr_t',
    });
    const MSL = koffi.struct('TFC_MSLLHOOKSTRUCT', {
      pt: POINT,
      mouseData: 'uint32_t',
      flags: 'uint32_t',
      time: 'uint32_t',
      dwExtraInfo: 'uintptr_t',
    });
    const HookProc = koffi.proto(
      'intptr_t __stdcall TFC_HookProc(int nCode, uintptr_t wParam, void *lParam)',
    );
    cached = {
      koffi,
      INPUT,
      KBD,
      MSL,
      HookProc,
      SendInput: user32.func('__stdcall', 'SendInput', 'uint32_t', [
        'uint32_t',
        koffi.pointer(INPUT),
        'int',
      ]),
      GetSystemMetrics: user32.func('int __stdcall GetSystemMetrics(int nIndex)'),
      SetWindowsHookExW: user32.func('__stdcall', 'SetWindowsHookExW', 'void *', [
        'int',
        koffi.pointer(HookProc),
        'void *',
        'uint32_t',
      ]),
      UnhookWindowsHookEx: user32.func('bool __stdcall UnhookWindowsHookEx(void *hhk)'),
      CallNextHookEx: user32.func(
        'intptr_t __stdcall CallNextHookEx(void *hhk, int nCode, uintptr_t wParam, void *lParam)',
      ),
      GetModuleHandleW: kernel32.func('void * __stdcall GetModuleHandleW(const char16_t *name)'),
    };
  } catch {
    failed = true;
    cached = null;
  }
  return cached;
}

/** SendInput de verdade. null fora do Windows ou se o koffi não carregar. */
export function loadWinInput(): InputBackend | null {
  const b = bind();
  if (!b) return null;
  const send = (inputs: object[]) => {
    b.SendInput(inputs.length, inputs, b.koffi.sizeof(b.INPUT));
  };
  const mouse = (dwFlags: number, dx = 0, dy = 0, mouseData = 0) => ({
    type: INPUT_MOUSE,
    u: { mi: { dx, dy, mouseData, dwFlags, time: 0, dwExtraInfo: TF_EXTRA_INFO } },
  });
  const BUTTON_FLAGS: Record<0 | 1 | 2, [number, number]> = {
    0: [MOUSEEVENTF.LEFTDOWN, MOUSEEVENTF.LEFTUP],
    1: [MOUSEEVENTF.MIDDLEDOWN, MOUSEEVENTF.MIDDLEUP],
    2: [MOUSEEVENTF.RIGHTDOWN, MOUSEEVENTF.RIGHTUP],
  };
  return {
    move(px, py) {
      const vs = {
        x: Number(b.GetSystemMetrics(SM.X)),
        y: Number(b.GetSystemMetrics(SM.Y)),
        width: Number(b.GetSystemMetrics(SM.CX)),
        height: Number(b.GetSystemMetrics(SM.CY)),
      };
      const { dx, dy } = toAbsolute(px, py, vs);
      send([mouse(MOUSEEVENTF.MOVE | MOUSEEVENTF.ABSOLUTE | MOUSEEVENTF.VIRTUALDESK, dx, dy)]);
    },
    button(btn, down) {
      const [d, u] = BUTTON_FLAGS[btn];
      send([mouse(down ? d : u)]);
    },
    wheel(dx, dy) {
      // mouseData é DWORD: negativo (para baixo/esquerda) em complemento de dois.
      if (dy) send([mouse(MOUSEEVENTF.WHEEL, 0, 0, dy >>> 0)]);
      if (dx) send([mouse(MOUSEEVENTF.HWHEEL, 0, 0, dx >>> 0)]);
    },
    key(k: ScanKey, down) {
      let flags: number = KEYEVENTF.SCANCODE;
      if (k.ext) flags |= KEYEVENTF.EXTENDEDKEY;
      if (!down) flags |= KEYEVENTF.KEYUP;
      send([
        {
          type: INPUT_KEYBOARD,
          u: { ki: { wVk: 0, wScan: k.scan, dwFlags: flags, time: 0, dwExtraInfo: TF_EXTRA_INFO } },
        },
      ]);
    },
  };
}

export interface HookCallbacks {
  physical: () => void;
  emergency: () => void;
  /** Os ganchos não voltaram depois de reinstalar (sem pausa nem emergência): acabar. */
  failed?: () => void;
}

/**
 * Ganchos de baixo nível. O Windows desliga um gancho em silêncio se o programa demorar a
 * responder; por isso, enquanto ligados, são reinstalados a cada 5 s.
 */
export class HookWatcher {
  private kbHook: unknown = null;
  private mouseHook: unknown = null;
  private kbCb: unknown = null;
  private mouseCb: unknown = null;
  private refreshTimer: NodeJS.Timeout | null = null;
  private physicalDown = new Set<number>();
  private cb: HookCallbacks | null = null;

  get running(): boolean {
    return this.cb !== null;
  }

  start(cb: HookCallbacks): boolean {
    const b = bind();
    if (!b) return false;
    this.cb = cb;
    if (!this.install(b)) {
      this.stop();
      return false;
    }
    this.refreshTimer = setInterval(() => {
      const bb = bind();
      if (!bb || !this.cb) return;
      this.uninstall(bb);
      if (this.install(bb)) return;
      this.uninstall(bb);
      if (this.install(bb)) return;
      const fail = this.cb.failed;
      this.stop();
      fail?.();
    }, 5_000);
    this.refreshTimer.unref();
    return true;
  }

  stop(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = null;
    const b = bind();
    if (b) this.uninstall(b);
    this.cb = null;
    this.physicalDown.clear();
  }

  private install(b: Bindings): boolean {
    const { koffi } = b;
    const hmod = b.GetModuleHandleW(null);
    this.kbCb = koffi.register((nCode: number, wParam: unknown, lParam: unknown) => {
      try {
        if (nCode >= 0) this.onKey(b, Number(wParam), lParam);
      } catch {
        // o gancho nunca pode travar
      }
      return b.CallNextHookEx(null, nCode, wParam, lParam);
    }, koffi.pointer(b.HookProc));
    this.mouseCb = koffi.register((nCode: number, wParam: unknown, lParam: unknown) => {
      try {
        if (nCode >= 0) this.onMouse(b, lParam);
      } catch {
        // idem
      }
      return b.CallNextHookEx(null, nCode, wParam, lParam);
    }, koffi.pointer(b.HookProc));
    this.kbHook = b.SetWindowsHookExW(WH_KEYBOARD_LL, this.kbCb, hmod, 0);
    this.mouseHook = b.SetWindowsHookExW(WH_MOUSE_LL, this.mouseCb, hmod, 0);
    return Boolean(this.kbHook && this.mouseHook);
  }

  private uninstall(b: Bindings): void {
    if (this.kbHook) b.UnhookWindowsHookEx(this.kbHook);
    if (this.mouseHook) b.UnhookWindowsHookEx(this.mouseHook);
    this.kbHook = null;
    this.mouseHook = null;
    if (this.kbCb) b.koffi.unregister(this.kbCb);
    if (this.mouseCb) b.koffi.unregister(this.mouseCb);
    this.kbCb = null;
    this.mouseCb = null;
  }

  private onKey(b: Bindings, msg: number, lParam: unknown): void {
    const k = b.koffi.decode(lParam, b.KBD) as { vkCode: number; flags: number };
    if ((k.flags & LLKHF_INJECTED) !== 0) return;
    const down = msg === WM_KEYDOWN || msg === WM_SYSKEYDOWN;
    if (down) this.physicalDown.add(k.vkCode);
    else this.physicalDown.delete(k.vkCode);
    if (down && isEmergency(k.vkCode, this.physicalDown)) {
      this.cb?.emergency();
      return;
    }
    this.cb?.physical();
  }

  private onMouse(b: Bindings, lParam: unknown): void {
    const m = b.koffi.decode(lParam, b.MSL) as { flags: number };
    if ((m.flags & LLMHF_INJECTED) !== 0) return;
    this.cb?.physical();
  }
}
