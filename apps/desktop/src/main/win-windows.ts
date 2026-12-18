/**
 * 0.5.5: janelas da barra de tarefas, inclusive as MINIMIZADAS (o capturador do Chromium pula
 * janelas minimizadas). Fala direto com o Windows (user32/dwmapi/kernel32) via koffi — a mesma
 * peça que a Etapa 6 vai usar para mouse e teclado. Fora do Windows não carrega (lista vazia).
 *
 * Só leitura + desminimizar: lista janelas, diz se uma está minimizada e a desminimiza ATRÁS do
 * Trickster (sem roubar o foco) quando a pessoa escolhe transmiti-la.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Fn = (...args: any[]) => any;

/** Uma janela como o Windows descreve (antes do filtro). */
export interface RawWindow {
  hwnd: number;
  title: string;
  className: string;
  visible: boolean;
  minimized: boolean;
  cloaked: boolean;
  toolWindow: boolean;
  appWindow: boolean;
  owned: boolean;
  pid: number;
}

/** Janela que pode aparecer na lista "Começar a transmitir". */
export interface TaskbarWindow {
  hwnd: number;
  title: string;
  pid: number;
  exe: string;
  minimized: boolean;
}

export interface WindowsApi {
  /** Janelas da barra de tarefas (abertas e minimizadas), sem as do próprio Trickster. */
  list(): TaskbarWindow[];
  /** true/false; null = a janela não existe mais. */
  isMinimized(hwnd: number): boolean | null;
  /** Desminimiza sem ativar e coloca logo atrás de `behind`. false = não conseguiu. */
  restoreBehind(hwnd: number, behind: number | null): boolean;
}

const IGNORED_CLASSES = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd']);

/**
 * Mesmo critério do Alt+Tab: visível (minimizada conta), não "escondida" pelo Windows (apps da
 * loja suspensos), com nome, sem janelinha de ferramenta e sem janela "filha" de outra — e nunca
 * do próprio Trickster (daria "espelho infinito").
 */
export function pickTaskbarWindows(raw: RawWindow[], ownPid: number): RawWindow[] {
  return raw.filter(
    (w) =>
      w.visible &&
      !w.cloaked &&
      w.title.trim().length > 0 &&
      !(w.toolWindow && !w.appWindow) &&
      !(w.owned && !w.appWindow) &&
      w.pid !== ownPid &&
      !IGNORED_CLASSES.has(w.className),
  );
}

/** "window:<hwnd>:0" (id do capturador) → hwnd; null se for tela ou outro formato. */
export function hwndOfSourceId(id: string): number | null {
  const m = /^window:(\d+):/.exec(id);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x80;
const WS_EX_APPWINDOW = 0x40000;
const GW_OWNER = 4;
const DWMWA_CLOAKED = 14;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const SW_SHOWNOACTIVATE = 4;
const SW_RESTORE = 9;
const WPF_RESTORETOMAXIMIZED = 0x2;
const SWP_NOSIZE = 0x1;
const SWP_NOMOVE = 0x2;
const SWP_NOACTIVATE = 0x10;

interface Bindings {
  EnumWindows: Fn;
  IsWindow: Fn;
  IsWindowVisible: Fn;
  IsIconic: Fn;
  GetWindowTextW: Fn;
  GetClassNameW: Fn;
  GetWindowLongPtrW: Fn;
  GetWindow: Fn;
  GetWindowThreadProcessId: Fn;
  GetWindowPlacement: Fn;
  ShowWindow: Fn;
  SetWindowPos: Fn;
  DwmGetWindowAttribute: Fn | null;
  OpenProcess: Fn;
  QueryFullProcessImageNameW: Fn;
  CloseHandle: Fn;
}

function bind(): Bindings {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  let dwm: any;
  try {
    dwm = koffi.load('dwmapi.dll');
  } catch {
    dwm = null;
  }
  const EnumProc = koffi.proto('bool __stdcall TF_EnumWindowsProc(uintptr_t hwnd, intptr_t lp)');
  return {
    EnumWindows: user32.func('__stdcall', 'EnumWindows', 'bool', [
      koffi.pointer(EnumProc),
      'intptr_t',
    ]),
    IsWindow: user32.func('bool __stdcall IsWindow(uintptr_t hWnd)'),
    IsWindowVisible: user32.func('bool __stdcall IsWindowVisible(uintptr_t hWnd)'),
    IsIconic: user32.func('bool __stdcall IsIconic(uintptr_t hWnd)'),
    GetWindowTextW: user32.func('int __stdcall GetWindowTextW(uintptr_t hWnd, void *buf, int n)'),
    GetClassNameW: user32.func('int __stdcall GetClassNameW(uintptr_t hWnd, void *buf, int n)'),
    GetWindowLongPtrW: user32.func('intptr_t __stdcall GetWindowLongPtrW(uintptr_t hWnd, int i)'),
    GetWindow: user32.func('uintptr_t __stdcall GetWindow(uintptr_t hWnd, uint32_t cmd)'),
    GetWindowThreadProcessId: user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32_t', [
      'uintptr_t',
      koffi.out(koffi.pointer('uint32_t')),
    ]),
    GetWindowPlacement: user32.func('bool __stdcall GetWindowPlacement(uintptr_t hWnd, void *wp)'),
    ShowWindow: user32.func('bool __stdcall ShowWindow(uintptr_t hWnd, int cmd)'),
    SetWindowPos: user32.func(
      'bool __stdcall SetWindowPos(uintptr_t hWnd, uintptr_t after, int x, int y, int cx, int cy, uint32_t flags)',
    ),
    DwmGetWindowAttribute: dwm
      ? dwm.func(
          'int32_t __stdcall DwmGetWindowAttribute(uintptr_t hWnd, uint32_t attr, void *pv, uint32_t cb)',
        )
      : null,
    OpenProcess: kernel32.func(
      'void * __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)',
    ),
    QueryFullProcessImageNameW: kernel32.func('__stdcall', 'QueryFullProcessImageNameW', 'bool', [
      'void *',
      'uint32_t',
      'void *',
      koffi.inout(koffi.pointer('uint32_t')),
    ]),
    CloseHandle: kernel32.func('bool __stdcall CloseHandle(void *h)'),
  };
}

function text(fn: Fn, hwnd: number, max: number): string {
  const buf = Buffer.alloc(max * 2);
  const n = Number(fn(hwnd, buf, max)) || 0;
  return buf.toString('utf16le', 0, Math.max(0, Math.min(n, max)) * 2);
}

class Win32Windows implements WindowsApi {
  private exeByPid = new Map<number, string>();

  constructor(
    private readonly b: Bindings,
    private readonly ownPid: number,
  ) {}

  private describe(hwnd: number): RawWindow {
    const b = this.b;
    const ex = Number(b.GetWindowLongPtrW(hwnd, GWL_EXSTYLE)) || 0;
    let cloaked = false;
    if (b.DwmGetWindowAttribute) {
      const v = Buffer.alloc(4);
      if (Number(b.DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, v, 4)) === 0) {
        cloaked = v.readUInt32LE(0) !== 0;
      }
    }
    const pid = [0];
    b.GetWindowThreadProcessId(hwnd, pid);
    return {
      hwnd,
      title: text(b.GetWindowTextW, hwnd, 300),
      className: text(b.GetClassNameW, hwnd, 128),
      visible: Boolean(b.IsWindowVisible(hwnd)),
      minimized: Boolean(b.IsIconic(hwnd)),
      cloaked,
      toolWindow: (ex & WS_EX_TOOLWINDOW) !== 0,
      appWindow: (ex & WS_EX_APPWINDOW) !== 0,
      owned: Number(b.GetWindow(hwnd, GW_OWNER)) !== 0,
      pid: pid[0] ?? 0,
    };
  }

  private exeOf(pid: number): string {
    const hit = this.exeByPid.get(pid);
    if (hit !== undefined) return hit;
    let exe = '';
    const h = this.b.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (h) {
      try {
        const buf = Buffer.alloc(1040);
        const size = [520];
        if (this.b.QueryFullProcessImageNameW(h, 0, buf, size)) {
          exe = buf.toString('utf16le', 0, (size[0] ?? 0) * 2);
        }
      } finally {
        this.b.CloseHandle(h);
      }
    }
    if (this.exeByPid.size > 500) this.exeByPid.clear();
    this.exeByPid.set(pid, exe);
    return exe;
  }

  list(): TaskbarWindow[] {
    const handles: number[] = [];
    this.b.EnumWindows((hwnd: number | bigint) => {
      if (handles.length < 2000) handles.push(Number(hwnd));
      return true;
    }, 0);
    const raw: RawWindow[] = [];
    for (const h of handles) {
      try {
        raw.push(this.describe(h));
      } catch {
        // janela fechou no meio: ignora
      }
    }
    return pickTaskbarWindows(raw, this.ownPid).map((w) => ({
      hwnd: w.hwnd,
      title: w.title.trim().slice(0, 300),
      pid: w.pid,
      exe: this.exeOf(w.pid),
      minimized: w.minimized,
    }));
  }

  isMinimized(hwnd: number): boolean | null {
    if (!this.b.IsWindow(hwnd)) return null;
    return Boolean(this.b.IsIconic(hwnd));
  }

  restoreBehind(hwnd: number, behind: number | null): boolean {
    const b = this.b;
    if (!b.IsWindow(hwnd)) return false;
    if (b.IsIconic(hwnd)) {
      const wp = Buffer.alloc(44);
      wp.writeUInt32LE(44, 0);
      const toMax =
        Boolean(b.GetWindowPlacement(hwnd, wp)) &&
        (wp.readUInt32LE(4) & WPF_RESTORETOMAXIMIZED) !== 0;
      // Normal: volta sem ativar. Estava maximizada: o Windows só devolve maximizada ativando;
      // quem chama traz o Trickster de volta para a frente logo depois.
      b.ShowWindow(hwnd, toMax ? SW_RESTORE : SW_SHOWNOACTIVATE);
    }
    if (behind) {
      b.SetWindowPos(hwnd, behind, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
    return !b.IsIconic(hwnd);
  }
}

let cached: WindowsApi | null = null;
let failed = false;

/** Carrega uma vez; fora do Windows (ou se o koffi falhar) devolve null e a lista fica como antes. */
export function loadWindowsApi(log?: {
  warn: (msg: string, extra?: unknown) => void;
}): WindowsApi | null {
  if (process.platform !== 'win32' || failed) return cached;
  if (cached) return cached;
  try {
    cached = new Win32Windows(bind(), process.pid);
  } catch (err) {
    failed = true;
    log?.warn('Lista de janelas do Windows indisponível', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return cached;
}

/**
 * Só para testes (TF_FAKE_WINDOWS=1, app não empacotado): finge que algumas janelas reais
 * estão minimizadas — elas somem do capturador (como no Windows) e aparecem nesta lista.
 */
export class FakeWindows implements WindowsApi {
  readonly hidden = new Map<number, string>();
  readonly restored: number[] = [];

  hide(hwnd: number, title: string): void {
    this.hidden.set(hwnd, title);
  }

  list(): TaskbarWindow[] {
    return [...this.hidden].map(([hwnd, title]) => ({
      hwnd,
      title,
      pid: 1,
      exe: '',
      minimized: true,
    }));
  }

  isMinimized(hwnd: number): boolean | null {
    return this.hidden.has(hwnd);
  }

  restoreBehind(hwnd: number): boolean {
    this.restored.push(hwnd);
    this.hidden.delete(hwnd);
    return true;
  }
}
