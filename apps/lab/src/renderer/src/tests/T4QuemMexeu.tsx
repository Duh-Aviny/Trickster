import { useEffect, useRef, useState } from 'react';
import { call, errMsg, saveResult } from '../api';
import { Card, Prompt } from '../Card';
import type { LabEvent, TestStatus } from '../../../main/contract';

const VK_F8 = 0x77;

type StepId =
  | 'ganchos'
  | 'f8-injetado'
  | 'f8-fisico'
  | 'mouse-injetado'
  | 'mouse-fisico'
  | 'emergencia-fisica'
  | 'emergencia-injetada'
  | 'prioridade';

const STEPS: { id: StepId; label: string; prompt?: string }[] = [
  { id: 'ganchos', label: 'Ligar a "escuta" de mouse e teclado' },
  { id: 'f8-injetado', label: 'Programa aperta F8 → deve ser reconhecido como "de mentira"' },
  {
    id: 'f8-fisico',
    label: 'Você aperta F8 → deve ser reconhecido como "de verdade"',
    prompt: 'Aperte a tecla F8 do seu teclado.',
  },
  { id: 'mouse-injetado', label: 'Programa mexe o mouse → "de mentira"' },
  {
    id: 'mouse-fisico',
    label: 'Você mexe o mouse → "de verdade"',
    prompt: 'Mexa o seu mouse um pouquinho.',
  },
  {
    id: 'emergencia-fisica',
    label: 'Você aperta Ctrl+Alt+Espaço → emergência reconhecida',
    prompt: 'Aperte juntas: Ctrl + Alt + Espaço.',
  },
  {
    id: 'emergencia-injetada',
    label: 'Programa aperta Ctrl+Alt+Espaço → deve ser ignorado (é "de mentira")',
  },
  {
    id: 'prioridade',
    label: 'Mouse girando sozinho pausa quando você mexe e volta 1,5 s depois',
    prompt:
      'Quando o mouse começar a girar sozinho, mexa o SEU mouse por 1 segundo e solte. Espere voltar a girar.',
  },
];

type StepState = 'pendente' | 'rodando' | 'ok' | 'falhou' | 'pulado';

export function T4QuemMexeu() {
  const [status, setStatus] = useState<TestStatus | 'rodando' | null>(null);
  const [summary, setSummary] = useState('');
  const [states, setStates] = useState<Record<StepId, StepState>>(
    () => Object.fromEntries(STEPS.map((s) => [s.id, 'pendente'])) as Record<StepId, StepState>,
  );
  const [prompt, setPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<unknown>(undefined);
  const waiters = useRef<Array<(e: LabEvent) => boolean>>([]);
  const log = useRef<Array<LabEvent & { at: number }>>([]);
  const skip = useRef<(() => void) | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);

  useEffect(
    () =>
      window.lab.onEvent((e) => {
        if (e.kind === 'input-step') return;
        log.current.push({ ...e, at: Date.now() });
        if (log.current.length > 2000) log.current.shift();
        waiters.current = waiters.current.filter((w) => !w(e));
      }),
    [],
  );

  /** Espera um evento que satisfaça o teste; resolve false em timeout ou se pular. */
  const waitFor = (test: (e: LabEvent) => boolean, ms: number) =>
    new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (v: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        skip.current = null;
        resolve(v);
      };
      const timer = setTimeout(() => finish(false), ms);
      skip.current = () => finish(false);
      waiters.current.push((e) => {
        if (test(e)) {
          finish(true);
          return true;
        }
        return false;
      });
    });

  const setStep = (id: StepId, s: StepState) => setStates((prev) => ({ ...prev, [id]: s }));

  const run = async () => {
    setError(null);
    setStatus('rodando');
    log.current = [];
    const results: Partial<Record<StepId, StepState>> = {};
    const mark = (id: StepId, s: StepState) => {
      results[id] = s;
      setStep(id, s);
    };
    let priority: unknown = null;
    try {
      mark('ganchos', 'rodando');
      const h = await call<{ ok: boolean; error?: string }>('lab:hooks-start');
      if (!h.ok && h.error?.includes('só no Windows')) {
        mark('ganchos', 'falhou');
        setStatus('indisponivel');
        setSummary(h.error);
        await saveResult('t4-quem-mexeu', 'indisponivel', h.error, {});
        return;
      }
      if (!h.ok) throw new Error(h.error ?? 'falha ao ligar a escuta');
      mark('ganchos', 'ok');

      mark('f8-injetado', 'rodando');
      const w1 = waitFor(
        (e) => e.kind === 'hook-key' && e.vk === VK_F8 && e.down && e.injected,
        3000,
      );
      await call('lab:inject', { what: 'f8' });
      mark('f8-injetado', (await w1) ? 'ok' : 'falhou');

      mark('f8-fisico', 'rodando');
      setPrompt(STEPS[2]!.prompt!);
      const w2 = await waitFor(
        (e) => e.kind === 'hook-key' && e.vk === VK_F8 && e.down && !e.injected,
        45000,
      );
      mark('f8-fisico', w2 ? 'ok' : 'falhou');
      setPrompt(null);

      mark('mouse-injetado', 'rodando');
      const w3 = waitFor((e) => e.kind === 'hook-mouse' && e.injected > 0, 3000);
      await call('lab:inject', { what: 'mouse-nudge' });
      mark('mouse-injetado', (await w3) ? 'ok' : 'falhou');

      mark('mouse-fisico', 'rodando');
      setPrompt(STEPS[4]!.prompt!);
      const w4 = await waitFor((e) => e.kind === 'hook-mouse' && e.physical > 0, 45000);
      mark('mouse-fisico', w4 ? 'ok' : 'falhou');
      setPrompt(null);

      mark('emergencia-fisica', 'rodando');
      setPrompt(STEPS[5]!.prompt!);
      const w5 = await waitFor((e) => e.kind === 'emergency' && !e.injected, 45000);
      mark('emergencia-fisica', w5 ? 'ok' : 'falhou');
      setPrompt(null);

      mark('emergencia-injetada', 'rodando');
      const w6 = waitFor((e) => e.kind === 'emergency', 3000);
      await call('lab:inject', { what: 'ctrl-alt-space' });
      const ev6 = await w6;
      const last = [...log.current].reverse().find((e) => e.kind === 'emergency');
      // OK = a combinação injetada foi reconhecida como "de mentira" (e portanto seria ignorada).
      mark(
        'emergencia-injetada',
        ev6 && last?.kind === 'emergency' && last.injected ? 'ok' : 'falhou',
      );

      mark('prioridade', 'rodando');
      setPrompt(STEPS[7]!.prompt!);
      const area = areaRef.current!.getBoundingClientRect();
      priority = await call('lab:priority-run', {
        area: { x: area.x, y: area.y, width: area.width, height: area.height },
        seconds: 15,
      });
      setPrompt(null);
      const evs = (priority as { events?: { state: string; t: number }[] }).events ?? [];
      let pauseOk = false;
      for (let i = 0; i < evs.length - 1; i++) {
        if (
          evs[i]!.state === 'paused' &&
          evs[i + 1]!.state === 'resumed' &&
          evs[i + 1]!.t - evs[i]!.t >= 1300
        ) {
          pauseOk = true;
        }
      }
      mark('prioridade', pauseOk ? 'ok' : 'falhou');
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setPrompt(null);
      await call('lab:hooks-stop').catch(() => undefined);
    }
    const vals = STEPS.map((s) => results[s.id] ?? 'pendente');
    const okCount = vals.filter((v) => v === 'ok').length;
    const st: TestStatus = okCount === STEPS.length ? 'ok' : okCount >= 2 ? 'parcial' : 'falhou';
    const text = `${okCount} de ${STEPS.length} etapas funcionaram`;
    const d = { results, priority, events: log.current.slice(-200) };
    setDetails(d);
    setStatus(st);
    setSummary(text);
    await saveResult('t4-quem-mexeu', st, text, d);
  };

  return (
    <Card
      id="t4"
      title="4. Quem mexeu?"
      what="Confere se o programa sabe a diferença entre você mexendo de verdade e o controle remoto. Nenhuma tecla é guardada — só se ela veio do teclado de verdade ou não."
      status={status}
      summary={summary}
      details={details}
    >
      <button type="button" onClick={() => void run()}>
        Rodar teste
      </button>
      {prompt && (
        <Prompt>
          {prompt}{' '}
          <button type="button" className="link" onClick={() => skip.current?.()}>
            pular
          </button>
        </Prompt>
      )}
      <ul className="checklist">
        {STEPS.map((s) => (
          <li key={s.id} className={`st-${states[s.id]}`}>
            {{ pendente: '○', rodando: '⏳', ok: '✅', falhou: '❌', pulado: '⏭️' }[states[s.id]]}{' '}
            {s.label}
          </li>
        ))}
      </ul>
      <div ref={areaRef} className="target small" aria-hidden="true">
        área onde o mouse gira
      </div>
      {error && <p className="error">⚠️ {error}</p>}
    </Card>
  );
}
