import { useEffect, useRef, useState } from 'react';
import { call, errMsg, saveResult, sleep } from '../api';
import { Card } from '../Card';
import { KEYBOARD_PLAN, expectedCodes, testPoints } from '../../../main/geometry';
import type { TestStatus } from '../../../main/contract';

const MODIFIERS = new Set([
  'ShiftLeft',
  'ShiftRight',
  'AltRight',
  'AltLeft',
  'ControlLeft',
  'ControlRight',
]);

export function evaluateKeyboard(codes: string[], text: string) {
  const want = expectedCodes();
  const codesOk = codes.length === want.length && codes.every((c, i) => c === want[i]);
  const textOk = text === KEYBOARD_PLAN.expectedAbnt2;
  return { codesOk, textOk, want, expectedText: KEYBOARD_PLAN.expectedAbnt2 };
}

export function T3MouseTeclado() {
  const [status, setStatus] = useState<TestStatus | 'rodando' | null>(null);
  const [summary, setSummary] = useState('');
  const [details, setDetails] = useState<unknown>(undefined);
  const [step, setStep] = useState('');
  const [error, setError] = useState<string | null>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const rec = useRef({
    clicks: [] as { x: number; y: number }[],
    right: 0,
    middle: 0,
    wheel: [] as number[],
    codes: [] as string[],
  });
  const running = useRef(false);

  useEffect(
    () =>
      window.lab.onEvent((e) => {
        if (e.kind === 'input-step') setStep(e.step);
      }),
    [],
  );

  // Esc (do seu teclado) cancela o teste a qualquer momento.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (running.current && e.key === 'Escape') void call('lab:input-abort');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const run = async () => {
    const target = targetRef.current;
    const box = textRef.current;
    if (!target || !box) return;
    setError(null);
    setStatus('rodando');
    rec.current = { clicks: [], right: 0, middle: 0, wheel: [], codes: [] };
    box.value = '';
    const r = (el: Element) => {
      const b = el.getBoundingClientRect();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    };
    running.current = true;
    // Trava a rolagem da página durante o teste: a rolagem automática não pode mover a tela
    // (na 1ª rodada no Windows, a página rolou e o clique na caixa de texto errou o alvo).
    const html = document.documentElement;
    const prevOverflow = html.style.overflow;
    html.style.overflow = 'hidden';
    try {
      const targetRect = r(target);
      const res = await call<{
        ok: boolean;
        error?: string;
        cursorChecks: { name: string; errorPx: number }[];
        expectedText?: string;
      }>('lab:input-run', { target: targetRect, textBox: r(box) });
      if (!res.ok && res.error?.includes('só no Windows')) {
        setStatus('indisponivel');
        setSummary(res.error);
        await saveResult('t3-mouse-teclado', 'indisponivel', res.error, res);
        return;
      }
      await sleep(300);
      const pts = testPoints(targetRect);
      const matched = pts.map((p) =>
        rec.current.clicks.some((c) => Math.hypot(c.x - p.x, c.y - p.y) <= 4),
      );
      const kb = evaluateKeyboard(rec.current.codes, box.value);
      const cursorOk =
        res.cursorChecks.length === pts.length && res.cursorChecks.every((c) => c.errorPx <= 2);
      const clicksOk = matched.every(Boolean);
      const buttonsOk = rec.current.right >= 1 && rec.current.middle >= 1;
      const wheelOk =
        rec.current.wheel.filter((d) => d > 0).length >= 2 &&
        rec.current.wheel.filter((d) => d < 0).length >= 1;
      const all = res.ok && cursorOk && clicksOk && buttonsOk && wheelOk && kb.codesOk && kb.textOk;
      const st: TestStatus = all ? 'ok' : res.ok && clicksOk && kb.codesOk ? 'parcial' : 'falhou';
      const text = [
        `posição do mouse ${cursorOk && clicksOk ? 'certa' : 'ERRADA'}`,
        `botões direito/meio ${buttonsOk ? 'ok' : 'falharam'}`,
        `rolagem ${wheelOk ? 'ok' : 'falhou'}`,
        `teclas físicas ${kb.codesOk ? 'certas' : 'ERRADAS'}`,
        `texto ABNT2 ${kb.textOk ? 'certo' : `diferente ("${box.value}")`}`,
        res.ok ? '' : `interrompido: ${res.error}`,
      ]
        .filter(Boolean)
        .join(' · ');
      const d = {
        res,
        matched,
        recorded: rec.current,
        typed: box.value,
        keyboard: kb,
        cursorOk,
        buttonsOk,
        wheelOk,
      };
      setDetails(d);
      setStatus(st);
      setSummary(text);
      await saveResult('t3-mouse-teclado', st, text, d);
    } catch (err) {
      setError(errMsg(err));
      setStatus(errMsg(err).includes('só no Windows') ? 'indisponivel' : 'falhou');
      await saveResult('t3-mouse-teclado', 'falhou', `erro: ${errMsg(err)}`, {});
    } finally {
      html.style.overflow = prevOverflow;
      running.current = false;
    }
  };

  return (
    <Card
      id="t3"
      title="3. Mouse e teclado automáticos"
      what="O Laboratório mexe o mouse sozinho, clica nos 5 pontos, usa os botões direito e do meio, rola, e digita com ç, acentos e AltGr — só aqui dentro."
      status={status}
      summary={summary}
      details={details}
    >
      <p className="muted">Durante o teste, não mexa no mouse. Para cancelar, aperte Esc.</p>
      <button type="button" onClick={() => void run()}>
        Rodar teste
      </button>
      {status === 'rodando' && step && <span className="muted"> — {step}</span>}
      <div
        ref={targetRef}
        className="target"
        data-testid="t3-target"
        onClick={(e) => rec.current.clicks.push({ x: e.clientX, y: e.clientY })}
        onContextMenu={(e) => {
          e.preventDefault();
          rec.current.right++;
        }}
        onAuxClick={(e) => {
          if (e.button === 1) rec.current.middle++;
        }}
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault(); // evita a rolagem automática do botão do meio
        }}
        onWheel={(e) => rec.current.wheel.push(e.deltaY)}
      >
        área de teste do mouse
      </div>
      <textarea
        ref={textRef}
        className="typebox"
        aria-label="Caixa de texto do teste"
        placeholder="O texto digitado automaticamente aparece aqui"
        onKeyDown={(e) => {
          // Guarda só a tecla física principal (inclui teclas mortas ´ e ~), sem modificadores.
          if (!MODIFIERS.has(e.code)) rec.current.codes.push(e.code);
        }}
      />
      {error && <p className="error">⚠️ {error}</p>}
    </Card>
  );
}
