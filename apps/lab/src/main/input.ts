import type { BrowserWindow } from 'electron';
import { screen } from 'electron';
import type { ClientRect } from './contract';
import { KEYBOARD_PLAN, testPoints, toAbsolute, type KeyChord, type KeyStroke } from './geometry';
import {
  INPUT_KEYBOARD,
  INPUT_MOUSE,
  KEYEVENTF,
  MOUSEEVENTF,
  SM,
  TF_EXTRA_INFO,
  loadWin32,
  pointerToBigInt,
  win32LoadError,
  type Win32,
} from './win32';

/**
 * Entrada simulada (SendInput) — base do controle remoto (Etapa 6).
 * Todas as ações conferem antes se a janela do Laboratório está na frente;
 * se não estiver (ou se o teste for cancelado), param na hora.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class InputDriver {
  private aborted = false;
  private pressedKeys = new Map<string, KeyStroke>();
  private pressedButtons = new Set<'left' | 'right' | 'middle'>();

  constructor(
    private readonly w: Win32,
    private readonly win: BrowserWindow,
  ) {}

  abort(): void {
    this.aborted = true;
  }

  private hwnd(): bigint {
    const buf = this.win.getNativeWindowHandle();
    return buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0));
  }

  isForeground(): boolean {
    return pointerToBigInt(this.w.GetForegroundWindow()) === this.hwnd();
  }

  private guard(): void {
    if (this.aborted) throw new Error('Teste cancelado');
    if (!this.isForeground())
      throw new Error('A janela do Laboratório saiu da frente — teste interrompido');
  }

  private send(inputs: object[]): number {
    const sent = this.w.SendInput(inputs.length, inputs, this.w.koffi.sizeof(this.w.INPUT));
    return Number(sent);
  }

  private virtualScreen() {
    return {
      x: this.w.GetSystemMetrics(SM.XVIRTUALSCREEN) as number,
      y: this.w.GetSystemMetrics(SM.YVIRTUALSCREEN) as number,
      width: this.w.GetSystemMetrics(SM.CXVIRTUALSCREEN) as number,
      height: this.w.GetSystemMetrics(SM.CYVIRTUALSCREEN) as number,
    };
  }

  /** Converte um ponto da área da janela (px CSS = DIP) em pixel físico da tela. */
  clientToPhysical(x: number, y: number): { x: number; y: number } {
    const b = this.win.getContentBounds();
    return screen.dipToScreenPoint({ x: b.x + x, y: b.y + y });
  }

  cursorPos(): { x: number; y: number } {
    const pt = { x: 0, y: 0 };
    this.w.GetCursorPos(pt);
    return pt;
  }

  moveToPhysical(px: number, py: number): void {
    this.guard();
    const { dx, dy } = toAbsolute(px, py, this.virtualScreen());
    this.send([
      {
        type: INPUT_MOUSE,
        u: {
          mi: {
            dx,
            dy,
            mouseData: 0,
            dwFlags: MOUSEEVENTF.MOVE | MOUSEEVENTF.ABSOLUTE | MOUSEEVENTF.VIRTUALDESK,
            time: 0,
            dwExtraInfo: TF_EXTRA_INFO,
          },
        },
      },
    ]);
  }

  private mouseFlags(flags: number, mouseData = 0): object {
    return {
      type: INPUT_MOUSE,
      u: { mi: { dx: 0, dy: 0, mouseData, dwFlags: flags, time: 0, dwExtraInfo: TF_EXTRA_INFO } },
    };
  }

  click(button: 'left' | 'right' | 'middle'): void {
    this.guard();
    const [down, up] =
      button === 'left'
        ? [MOUSEEVENTF.LEFTDOWN, MOUSEEVENTF.LEFTUP]
        : button === 'right'
          ? [MOUSEEVENTF.RIGHTDOWN, MOUSEEVENTF.RIGHTUP]
          : [MOUSEEVENTF.MIDDLEDOWN, MOUSEEVENTF.MIDDLEUP];
    this.pressedButtons.add(button);
    this.send([this.mouseFlags(down)]);
    this.send([this.mouseFlags(up)]);
    this.pressedButtons.delete(button);
  }

  wheel(notches: number): void {
    this.guard();
    // mouseData é DWORD: valores negativos (para baixo) em complemento de dois.
    const delta = (notches * 120) >>> 0;
    this.send([this.mouseFlags(MOUSEEVENTF.WHEEL, delta)]);
  }

  private keyInput(k: KeyStroke, up: boolean): object {
    let flags = KEYEVENTF.SCANCODE;
    if (k.extended) flags |= KEYEVENTF.EXTENDEDKEY;
    if (up) flags |= KEYEVENTF.KEYUP;
    return {
      type: INPUT_KEYBOARD,
      u: { ki: { wVk: 0, wScan: k.scan, dwFlags: flags, time: 0, dwExtraInfo: TF_EXTRA_INFO } },
    };
  }

  keyDown(k: KeyStroke): void {
    this.guard();
    this.pressedKeys.set(k.code, k);
    this.send([this.keyInput(k, false)]);
  }

  keyUp(k: KeyStroke): void {
    this.pressedKeys.delete(k.code);
    this.send([this.keyInput(k, true)]);
  }

  async chord(c: KeyChord, gapMs = 25): Promise<void> {
    for (const h of c.hold) {
      this.keyDown(h);
      await sleep(gapMs);
    }
    this.keyDown(c.key);
    await sleep(gapMs);
    this.keyUp(c.key);
    for (const h of [...c.hold].reverse()) {
      await sleep(gapMs);
      this.keyUp(h);
    }
  }

  /** Solta tudo que possa ter ficado apertado (usado em erro, cancelamento e fim). */
  releaseAll(): void {
    for (const k of this.pressedKeys.values()) {
      try {
        this.send([this.keyInput(k, true)]);
      } catch {
        /* segue soltando o resto */
      }
    }
    this.pressedKeys.clear();
    for (const b of this.pressedButtons) {
      const up =
        b === 'left'
          ? MOUSEEVENTF.LEFTUP
          : b === 'right'
            ? MOUSEEVENTF.RIGHTUP
            : MOUSEEVENTF.MIDDLEUP;
      this.send([this.mouseFlags(up)]);
    }
    this.pressedButtons.clear();
  }
}

export function createDriver(win: BrowserWindow): {
  driver: InputDriver | null;
  error: string | null;
} {
  const w = loadWin32();
  if (!w) return { driver: null, error: win32LoadError() ?? 'indisponível' };
  return { driver: new InputDriver(w, win), error: null };
}

/** Teste 3: move, clica, rola e digita dentro da janela do Laboratório. */
export async function runInputTest(
  driver: InputDriver,
  win: BrowserWindow,
  target: ClientRect,
  textBox: ClientRect,
  onStep: (s: string) => void,
) {
  const points = testPoints(target);
  const cursorChecks: Array<{
    name: string;
    client: { x: number; y: number };
    expectedPhysical: { x: number; y: number };
    actualPhysical: { x: number; y: number };
    errorPx: number;
  }> = [];
  const steps: string[] = [];
  const step = (s: string) => {
    steps.push(s);
    onStep(s);
  };

  win.show();
  win.focus();
  await sleep(300);
  if (!driver.isForeground()) {
    return {
      ok: false,
      error: 'A janela do Laboratório não está na frente',
      steps,
      cursorChecks,
      points,
    };
  }

  try {
    for (const p of points) {
      step(`mover e clicar: ${p.name}`);
      const phys = driver.clientToPhysical(p.x, p.y);
      driver.moveToPhysical(phys.x, phys.y);
      await sleep(90);
      const actual = driver.cursorPos();
      cursorChecks.push({
        name: p.name,
        client: { x: p.x, y: p.y },
        expectedPhysical: phys,
        actualPhysical: actual,
        errorPx: Math.hypot(actual.x - phys.x, actual.y - phys.y),
      });
      driver.click('left');
      await sleep(90);
    }
    const center = points[points.length - 1]!;
    const pc = driver.clientToPhysical(center.x, center.y);
    driver.moveToPhysical(pc.x, pc.y);
    await sleep(60);
    step('clique direito');
    driver.click('right');
    await sleep(120);
    step('clique do meio');
    driver.click('middle');
    await sleep(120);
    step('rolagem (2 para baixo, 1 para cima)');
    driver.wheel(-1);
    await sleep(60);
    driver.wheel(-1);
    await sleep(60);
    driver.wheel(1);
    await sleep(120);

    step('clicar na caixa de texto');
    const tb = driver.clientToPhysical(
      textBox.x + textBox.width / 2,
      textBox.y + textBox.height / 2,
    );
    driver.moveToPhysical(tb.x, tb.y);
    await sleep(60);
    driver.click('left');
    await sleep(200);
    step('digitar (teclas físicas ABNT2)');
    for (const c of KEYBOARD_PLAN.chords) {
      await driver.chord(c);
      await sleep(35);
    }
    await sleep(200);
    step('concluído');
    return { ok: true, steps, cursorChecks, points, expectedText: KEYBOARD_PLAN.expectedAbnt2 };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      steps,
      cursorChecks,
      points,
    };
  } finally {
    driver.releaseAll();
  }
}
