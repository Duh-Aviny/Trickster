import { useState } from 'react';
import { call, errMsg, fileUrl, saveResult, sleep, type Tool } from '../api';
import { TEST_TONE_HZ, TonePlayer } from '../audioTools';
import { Card } from '../Card';
import type { TestStatus } from '../../../main/contract';

interface Session {
  pid: number;
  exe: string;
  device: string;
  state: string;
  system: boolean;
  peak: number;
}
interface Capture {
  pid: number;
  exe: string;
  step: string;
  hr: string;
  frames: number;
  peak: number;
  rms: number;
}
interface CaptureResult {
  captures: Capture[];
  allOk: boolean;
  mixPeak: number;
  mixRms: number;
  toneRatio: number;
  wav: boolean;
}

const tone = new TonePlayer();

/**
 * Programas que recebem o som dos outros e tocam de novo (FxSound, Voicemeeter).
 * Capturar eles = capturar tudo (inclusive o próprio Trickster) → eco. Ficam desmarcados.
 */
export const isAudioRouter = (exe: string) =>
  /fxsound|voicemeeter|vb-?audio|equalizer ?apo/i.test(exe);

export function T1SomPorApp() {
  const [status, setStatus] = useState<TestStatus | 'rodando' | null>(null);
  const [summary, setSummary] = useState('');
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [selfPid, setSelfPid] = useState<number>(0);
  const [appsResult, setAppsResult] = useState<CaptureResult | null>(null);
  const [echo, setEcho] = useState<{
    include: CaptureResult;
    exclude: CaptureResult;
    selected?: CaptureResult;
  } | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const list = async () => {
    setError(null);
    try {
      const { pid } = await call<{ pid: number }>('lab:self-pid');
      setSelfPid(pid);
      const r = await call<Tool<{ sessions: Session[] }>>('lab:audio-sessions');
      if (!r.ok) throw new Error(r.error);
      // Uma linha por processo (o mesmo app pode ter sessões em vários dispositivos).
      const byPid = new Map<number, Session>();
      for (const s of r.data.sessions) {
        if (s.pid === 0 || s.system) continue;
        const prev = byPid.get(s.pid);
        if (!prev || s.peak > prev.peak || s.state === 'active') byPid.set(s.pid, s);
      }
      const unique = [...byPid.values()].sort((a, b) => b.peak - a.peak);
      setSessions(unique);
      setSelected(
        new Set(
          unique
            .filter((s) => s.state === 'active' && s.pid !== pid && !isAudioRouter(s.exe))
            .map((s) => s.pid),
        ),
      );
      if (!unique.length)
        setError('Nenhum programa com som encontrado. Toque um vídeo ou uma música e atualize.');
    } catch (err) {
      setError(errMsg(err));
      if (errMsg(err).includes('só no Windows')) setStatus('indisponivel');
    }
  };

  const persist = async (apps: CaptureResult | null, ec: typeof echo, extra?: string) => {
    const appsOk = !!apps && apps.allOk && apps.captures.every((c) => c.frames > 0);
    const appsHeard = !!apps && apps.mixPeak > 0.001;
    // Sem eco = o apito do próprio app aparece quando gravamos só ele e NÃO aparece quando
    // gravamos só os programas marcados (modo usado no Trickster). O modo "tudo menos o app"
    // fica só como informação (com FxSound/Voicemeeter ele não serve).
    const echoOk =
      !!ec && ec.include.toneRatio > 0.2 && !!ec.selected && ec.selected.toneRatio < 0.05;
    let st: TestStatus = 'falhou';
    if (appsOk && appsHeard && echoOk) st = 'ok';
    else if (appsOk || echoOk) st = 'parcial';
    const text = [
      apps
        ? `captura por app: ${appsOk ? 'funcionou' : 'falhou'}${appsOk && !appsHeard ? ' (mas silenciosa)' : ''}`
        : 'captura por app: não rodou',
      ec
        ? `sem eco gravando só os marcados: ${echoOk ? 'SIM' : 'NÃO'} (apito: só o lab ${(ec.include.toneRatio * 100).toFixed(0)}%, só os marcados ${ec.selected ? `${(ec.selected.toneRatio * 100).toFixed(1)}%` : 'não rodou'}, tudo menos o lab ${(ec.exclude.toneRatio * 100).toFixed(1)}%)`
        : 'teste de eco: não rodou',
      extra,
    ]
      .filter(Boolean)
      .join(' · ');
    setStatus(st);
    setSummary(text);
    await saveResult('t1-som-por-app', st, text, { sessions, selfPid, apps, echo: ec });
  };

  const recordApps = async () => {
    setError(null);
    setStatus('rodando');
    try {
      const pids = [...selected];
      if (!pids.length) throw new Error('Marque pelo menos um programa');
      const r = await call<Tool<CaptureResult>>('lab:audio-capture', {
        mode: 'include',
        pids,
        seconds: 5,
        file: 't1-apps-marcados.wav',
      });
      if (!r.ok) throw new Error(r.error);
      setAppsResult(r.data);
      setAudioUrl(await fileUrl('t1-apps-marcados.wav', 'audio/wav'));
      await persist(r.data, echo);
    } catch (err) {
      setError(errMsg(err));
      await persist(appsResult, echo, `erro: ${errMsg(err)}`);
    }
  };

  const echoTest = async () => {
    setError(null);
    setStatus('rodando');
    try {
      const pid = selfPid || (await call<{ pid: number }>('lab:self-pid')).pid;
      tone.start();
      await sleep(600);
      const inc = await call<Tool<CaptureResult>>('lab:audio-capture', {
        mode: 'include',
        pids: [pid],
        seconds: 4,
        tone: TEST_TONE_HZ,
        file: 't1-so-o-laboratorio.wav',
      });
      const pidsSel = [...selected].filter((p) => p !== pid);
      const sel = pidsSel.length
        ? await call<Tool<CaptureResult>>('lab:audio-capture', {
            mode: 'include',
            pids: pidsSel,
            seconds: 4,
            tone: TEST_TONE_HZ,
            file: 't1-marcados-com-apito.wav',
          })
        : null;
      const exc = await call<Tool<CaptureResult>>('lab:audio-capture', {
        mode: 'exclude',
        pids: [pid],
        seconds: 4,
        tone: TEST_TONE_HZ,
        file: 't1-tudo-menos-o-laboratorio.wav',
      });
      tone.stop();
      if (!inc.ok) throw new Error(`incluir: ${inc.error}`);
      if (!exc.ok) throw new Error(`excluir: ${exc.error}`);
      const ec = {
        include: inc.data,
        exclude: exc.data,
        ...(sel?.ok ? { selected: sel.data } : {}),
      };
      setEcho(ec);
      await persist(appsResult, ec);
    } catch (err) {
      tone.stop();
      setError(errMsg(err));
      await persist(appsResult, echo, `erro: ${errMsg(err)}`);
    }
  };

  return (
    <Card
      id="t1"
      title="1. Som por aplicativo"
      what="Mostra os programas que estão tocando som e grava só os que você marcar. Depois confere se o som do próprio Laboratório fica de fora (é isso que evita o eco)."
      status={status}
      summary={summary}
      details={{ selfPid, sessions, appsResult, echo }}
    >
      <ol className="steps">
        <li>Deixe tocando um vídeo (YouTube) e uma música (Spotify, por exemplo).</li>
        <li>
          <button type="button" onClick={() => void list()}>
            Atualizar lista
          </button>
        </li>
        {sessions.length > 0 && (
          <li>
            <table className="table">
              <thead>
                <tr>
                  <th>Enviar?</th>
                  <th>Programa</th>
                  <th>Tocando agora</th>
                  <th>Dispositivo</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.pid}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Enviar ${s.exe}`}
                        checked={selected.has(s.pid)}
                        disabled={s.pid === selfPid}
                        onChange={(e) => {
                          const next = new Set(selected);
                          if (e.target.checked) next.add(s.pid);
                          else next.delete(s.pid);
                          setSelected(next);
                        }}
                      />
                    </td>
                    <td>
                      {s.exe || `processo ${s.pid}`} {s.pid === selfPid && '🔒 (este Laboratório)'}
                      {isAudioRouter(s.exe) && ' ⚠️ repassa o som dos outros (deixe desmarcado)'}
                    </td>
                    <td>{s.state === 'active' ? `sim (${Math.round(s.peak * 100)}%)` : 'não'}</td>
                    <td className="muted">{s.device}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button type="button" onClick={() => void recordApps()}>
              Gravar 5 segundos dos marcados
            </button>
          </li>
        )}
        <li>
          <button type="button" onClick={() => void echoTest()}>
            Teste de eco (automático)
          </button>{' '}
          <span className="muted">
            Vai tocar um apito por uns 13 segundos. É normal. Marque antes os programas (ex.:
            chrome).
          </span>
        </li>
      </ol>
      {appsResult && (
        <div className="result-block">
          <strong>Gravação dos marcados:</strong>
          <ul>
            {appsResult.captures.map((c) => (
              <li key={c.pid}>
                {c.exe || c.pid}:{' '}
                {c.step === 'done'
                  ? `ok, volume máx. ${Math.round(c.peak * 100)}%`
                  : `falhou em ${c.step} (${c.hr})`}
              </li>
            ))}
          </ul>
          {audioUrl && <audio controls src={audioUrl} aria-label="Ouvir gravação dos marcados" />}
        </div>
      )}
      {echo && (
        <p className="result-block">
          Apito pego gravando <em>só o Laboratório</em>: {(echo.include.toneRatio * 100).toFixed(0)}
          % · gravando <em>só os marcados</em>:{' '}
          {echo.selected ? `${(echo.selected.toneRatio * 100).toFixed(1)}%` : '—'} · gravando{' '}
          <em>tudo menos o Laboratório</em>: {(echo.exclude.toneRatio * 100).toFixed(1)}%
        </p>
      )}
      {error && <p className="error">⚠️ {error}</p>}
    </Card>
  );
}
