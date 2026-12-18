/**
 * Ligação com o Windows (user32/kernel32) via koffi. Só carrega no Windows.
 * Usado pelos testes 3 (SendInput) e 4 (hooks de baixo nível).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Fn = (...args: any[]) => any;

export const INPUT_MOUSE = 0;
export const INPUT_KEYBOARD = 1;

export const MOUSEEVENTF = {
  MOVE: 0x0001,
  LEFTDOWN: 0x0002,
  LEFTUP: 0x0004,
  RIGHTDOWN: 0x0008,
  RIGHTUP: 0x0010,
  MIDDLEDOWN: 0x0020,
  MIDDLEUP: 0x0040,
  WHEEL: 0x0800,
  VIRTUALDESK: 0x4000,
  ABSOLUTE: 0x8000,
} as const;

export const KEYEVENTF = { EXTENDEDKEY: 0x0001, KEYUP: 0x0002, SCANCODE: 0x0008 } as const;

export const SM = {
  XVIRTUALSCREEN: 76,
  YVIRTUALSCREEN: 77,
  CXVIRTUALSCREEN: 78,
  CYVIRTUALSCREEN: 79,
};

export const WH_KEYBOARD_LL = 13;
export const WH_MOUSE_LL = 14;
export const LLKHF_INJECTED = 0x10;
export const LLMHF_INJECTED = 0x01;
export const WM = {
  KEYDOWN: 0x0100,
  KEYUP: 0x0101,
  SYSKEYDOWN: 0x0104,
  SYSKEYUP: 0x0105,
  MOUSEMOVE: 0x0200,
} as const;

/** Marca colocada em toda entrada injetada pelo Trickster ("TF" + 1). */
export const TF_EXTRA_INFO = 0x54460001;

export interface Win32 {
  koffi: any;
  SendInput: Fn;
  INPUT: any;
  GetSystemMetrics: Fn;
  GetForegroundWindow: Fn;
  GetCursorPos: Fn;
  SetWindowsHookExW: Fn;
  UnhookWindowsHookEx: Fn;
  CallNextHookEx: Fn;
  GetModuleHandleW: Fn;
  HookProc: any;
  KBDLLHOOKSTRUCT: any;
  MSLLHOOKSTRUCT: any;
}

let cached: Win32 | null = null;
let loadError: string | null = null;

export function loadWin32(): Win32 | null {
  if (process.platform !== 'win32') {
    loadError = 'Disponível só no Windows';
    return null;
  }
  if (cached || loadError) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');

    const MOUSEINPUT = koffi.struct('TF_MOUSEINPUT', {
      dx: 'int32_t',
      dy: 'int32_t',
      mouseData: 'uint32_t',
      dwFlags: 'uint32_t',
      time: 'uint32_t',
      dwExtraInfo: 'uintptr_t',
    });
    const KEYBDINPUT = koffi.struct('TF_KEYBDINPUT', {
      wVk: 'uint16_t',
      wScan: 'uint16_t',
      dwFlags: 'uint32_t',
      time: 'uint32_t',
      dwExtraInfo: 'uintptr_t',
    });
    const HARDWAREINPUT = koffi.struct('TF_HARDWAREINPUT', {
      uMsg: 'uint32_t',
      wParamL: 'uint16_t',
      wParamH: 'uint16_t',
    });
    const INPUT = koffi.struct('TF_INPUT', {
      type: 'uint32_t',
      u: koffi.union('TF_INPUT_UNION', { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT }),
    });
    const POINT = koffi.struct('TF_POINT', { x: 'int32_t', y: 'int32_t' });
    const KBDLLHOOKSTRUCT = koffi.struct('TF_KBDLLHOOKSTRUCT', {
      vkCode: 'uint32_t',
      scanCode: 'uint32_t',
      flags: 'uint32_t',
      time: 'uint32_t',
      dwExtraInfo: 'uintptr_t',
    });
    const MSLLHOOKSTRUCT = koffi.struct('TF_MSLLHOOKSTRUCT', {
      pt: POINT,
      mouseData: 'uint32_t',
      flags: 'uint32_t',
      time: 'uint32_t',
      dwExtraInfo: 'uintptr_t',
    });
    const HookProc = koffi.proto(
      'intptr_t __stdcall TF_HookProc(int nCode, uintptr_t wParam, void *lParam)',
    );

    cached = {
      koffi,
      INPUT,
      KBDLLHOOKSTRUCT,
      MSLLHOOKSTRUCT,
      HookProc,
      SendInput: user32.func('__stdcall', 'SendInput', 'uint32_t', [
        'uint32_t',
        koffi.pointer(INPUT),
        'int',
      ]),
      GetSystemMetrics: user32.func('int __stdcall GetSystemMetrics(int nIndex)'),
      GetForegroundWindow: user32.func('void * __stdcall GetForegroundWindow()'),
      GetCursorPos: user32.func('__stdcall', 'GetCursorPos', 'bool', [
        koffi.out(koffi.pointer(POINT)),
      ]),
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
    return cached;
  } catch (err) {
    loadError = `Falha ao carregar koffi/user32: ${err instanceof Error ? err.message : String(err)}`;
    return null;
  }
}

export function win32LoadError(): string | null {
  return loadError;
}

export function pointerToBigInt(p: unknown): bigint {
  if (typeof p === 'bigint') return p;
  if (typeof p === 'number') return BigInt(p);
  return 0n;
}
