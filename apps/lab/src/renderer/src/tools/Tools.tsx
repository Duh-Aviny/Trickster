import { useEffect, useRef, useState, type ReactNode } from 'react';
import { call, errMsg, fileUrl, type Tool } from '../api';
import { recordStream } from '../audioTools';
import { isAudioRouter } from '../tests/T1SomPorApp';

/**
 * Caixa de ferramentas do Laboratório (Etapa LAB-FERRAMENTAS, D-133).
 * Visual simples de oficina (D-134): cada ferramenta faz uma coisa e mostra o resultado.
 */

function ToolCard(props: {
  id: string;
  icon: string;
  title: string;
  what: string;
  children: ReactNode;
}) {
  return (
    <section className="card tool" id={props.id} aria-label={props.title}>
      <header className="card-head">
        <h2>
          {props.icon} {props.title}
        </h2>
      </header>
      <p className="muted">{props.what}</p>
      {props.children}
    </section>
  );
}

// ── 📋 Mandar o registro ─────────────────────────────────────────────────────

interface LogCopy {
  ok: boolean;
  logFile: string | null;
  summaryFile: string;
  bytes: number;
  version: string | null;
  error?: string;
}

export function ToolLog() {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<LogCopy | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      setRes(await call<LogCopy>('tool:send-log'));
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  };
  return (
    <ToolCard
      id="tool-log"
      icon="📋"
      title="Salvar registro para o equipe"
      what="Salva o registro do Trickster e um resumo do PC como arquivos na pasta do laboratório, onde o equipe consegue ler. Não vai para o Ctrl+V. Cada clique substitui o anterior."
    >
      <div className="row">
        <button type="button" disabled={busy} onClick={() => void go()} data-testid="btn-send-log">
          {busy ? 'Salvando…' : 'Salvar registro para o equipe'}
        </button>
        <button type="button" onClick={() => void call('lab:open-folder')}>
          Abrir pasta
        </button>
      </div>
      {res && (
        <p className={res.ok ? 'ok' : 'warn'} data-testid="send-log-result">
          {res.ok
            ? `✅ Salvo na pasta laboratorio (${Math.round(res.bytes / 1024)} KB, Trickster ${res.version ?? '?'}). Agora é só avisar o equipe — não vai para o Ctrl+V.`
            : `⚠️ ${res.error ?? 'Não deu certo.'} O resumo do PC foi salvo mesmo assim (${res.summaryFile}).`}
        </p>
      )}
      {err && <p className="error">⚠️ {err}</p>}
    </ToolCard>
  );
}

// ── 🎤 Teste do microfone ────────────────────────────────────────────────────

type MicMode = 'cru' | 'twisted' | 'tratado';
const MODE_LABEL: Record<MicMode, string> = {
  cru: 'Cru (sem nenhum tratamento)',
  twisted: 'Como o Trickster (só anti-eco)',
  tratado: 'Com tudo (anti-eco, chiado, volume)',
};

/** O que o volume significa — as mesmas faixas do aviso "microfone sem som" (D-130). */
export function classifyDb(db: number): { label: string; kind: 'dead' | 'hiss' | 'voice' } {
  if (db <= -90) return { label: 'silêncio absoluto (nada chegando)', kind: 'dead' };
  if (db < -50) return { label: 'chiado de fundo (microfone vivo, você quieto)', kind: 'hiss' };
  return { label: 'voz / som', kind: 'voice' };
}

export function ToolMic() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [mode, setMode] = useState<MicMode>('cru');
  const [running, setRunning] = useState(false);
  const [db, setDb] = useState(-100);
  const [minDb, setMinDb] = useState(0);
  const [maxDb, setMaxDb] = useState(-100);
  const [label, setLabel] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [rec, setRec] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const stream = useRef<MediaStream | null>(null);
  const stopFn = useRef<(() => void) | null>(null);

  const loadDevices = async () => {
    const list = await navigator.mediaDevices.enumerateDevices();
    setDevices(list.filter((d) => d.kind === 'audioinput'));
  };
  useEffect(() => {
    navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setDevices(list.filter((d) => d.kind === 'audioinput')))
      .catch(() => {});
    return () => stopFn.current?.();
  }, []);

  const stop = () => {
    stopFn.current?.();
    stopFn.current = null;
    setRunning(false);
  };

  const start = async () => {
    stop();
    setNote(null);
    setRec(null);
    try {
      const processing = mode === 'tratado';
      const s = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          echoCancellation: mode !== 'cru',
          noiseSuppression: processing,
          autoGainControl: processing,
        },
      });
      stream.current = s;
      const track = s.getAudioTracks()[0];
      setLabel(track?.label ?? '?');
      track?.addEventListener('ended', () =>
        setNote('⚠️ O microfone foi desconectado (ou o Windows o tirou).'),
      );
      void loadDevices().catch(() => {});
      const ctx = new AudioContext();
      const an = ctx.createAnalyser();
      an.fftSize = 2_048;
      ctx.createMediaStreamSource(s).connect(an);
      const buf = new Float32Array(an.fftSize);
      const window5s: number[] = [];
      let lo = 0;
      let hi = -100;
      const timer = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        const rms = Math.sqrt(sum / buf.length);
        const d = rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100;
        window5s.push(d);
        if (window5s.length > 50) window5s.shift();
        lo = Math.min(...window5s);
        hi = Math.max(hi, d);
        setDb(d);
        setMinDb(lo);
        setMaxDb(hi);
      }, 100);
      stopFn.current = () => {
        clearInterval(timer);
        void ctx.close();
        s.getTracks().forEach((t) => t.stop());
        stream.current = null;
      };
      setRunning(true);
    } catch (e) {
      const name = (e as { name?: string }).name ?? '';
      setNote(
        name === 'NotAllowedError'
          ? '⚠️ O Windows não deixou usar o microfone (Configurações → Privacidade → Microfone).'
          : name === 'NotFoundError'
            ? '⚠️ Nenhum microfone encontrado.'
            : `⚠️ ${errMsg(e)}`,
      );
    }
  };

  const record = async () => {
    if (!stream.current) return;
    setRecording(true);
    try {
      const blob = await recordStream(stream.current, 5);
      setRec(URL.createObjectURL(blob));
    } catch (e) {
      setNote(`⚠️ ${errMsg(e)}`);
    }
    setRecording(false);
  };

  const pct = Math.max(0, Math.min(100, ((db + 100) / 100) * 100));
  const cls = classifyDb(db);
  return (
    <ToolCard
      id="tool-mic"
      icon="🎤"
      title="Teste do microfone"
      what="Mostra ao vivo o que chega de cada microfone. Use para descobrir se o problema é o microfone, o Voicemeeter ou o programa."
    >
      <div className="row wrap">
        <select
          value={deviceId}
          onChange={(e) => setDeviceId(e.target.value)}
          aria-label="Microfone"
        >
          <option value="">Padrão do Windows</option>
          {devices
            .filter(
              (d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications',
            )
            .map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `Microfone ${i + 1}`}
              </option>
            ))}
        </select>
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as MicMode)}
          aria-label="Tratamento"
        >
          {(Object.keys(MODE_LABEL) as MicMode[]).map((m) => (
            <option key={m} value={m}>
              {MODE_LABEL[m]}
            </option>
          ))}
        </select>
        {running ? (
          <button type="button" onClick={stop}>
            Parar
          </button>
        ) : (
          <button type="button" onClick={() => void start()} data-testid="btn-mic-start">
            Ligar
          </button>
        )}
      </div>
      {running && (
        <>
          <p className="muted small">Ouvindo: {label}</p>
          <div className="meter" aria-label="Volume do microfone">
            <div className={`meter-fill ${cls.kind}`} style={{ width: `${pct}%` }} />
          </div>
          <p data-testid="mic-reading">
            <b>{db.toFixed(0)} dB</b> — {cls.label}
            <br />
            <span className="muted small">
              Mais baixo nos últimos 5 s: {minDb.toFixed(0)} dB · mais alto: {maxDb.toFixed(0)} dB
            </span>
          </p>
          <div className="row">
            <button type="button" disabled={recording} onClick={() => void record()}>
              {recording ? 'Gravando 5 s…' : 'Gravar 5 s e ouvir'}
            </button>
            {rec && <audio controls src={rec} data-testid="mic-playback" />}
          </div>
        </>
      )}
      {note && <p className="warn">{note}</p>}
    </ToolCard>
  );
}

// ── 🔊 Sons do Windows ───────────────────────────────────────────────────────

interface Session {
  pid: number;
  exe: string;
  state: string;
  system: boolean;
  peak: number;
}
interface CaptureResult {
  captures: { pid: number; exe: string; step: string; hr: string; peak: number }[];
  allOk: boolean;
  mixPeak: number;
  wav: boolean;
}

export function ToolSounds() {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pid, setPid] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [cap, setCap] = useState<string | null>(null);
  const [wav, setWav] = useState<string | null>(null);

  const refresh = async () => {
    setErr(null);
    try {
      const r = await call<Tool<{ sessions: Session[] }>>('lab:audio-sessions');
      if (!r.ok) throw new Error(r.error);
      setSessions(r.data.sessions.filter((s) => !s.system && s.pid > 0));
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  const capture = async () => {
    if (!pid) return;
    setBusy(true);
    setCap(null);
    setWav(null);
    try {
      const r = await call<Tool<CaptureResult>>('lab:audio-capture', {
        mode: 'include',
        pids: [pid],
        seconds: 3,
        file: 'ferramenta-som.wav',
      });
      if (!r.ok) throw new Error(r.error);
      const c = r.data.captures[0];
      setCap(
        r.data.allOk
          ? `✅ Capturou: volume máximo ${Math.round(r.data.mixPeak * 100)}%${r.data.mixPeak < 0.001 ? ' (silêncio — o programa estava tocando?)' : ''}`
          : `❌ Falhou em "${c?.step ?? '?'}" (${c?.hr ?? '?'})`,
      );
      if (r.data.wav) setWav(await fileUrl('ferramenta-som.wav', 'audio/wav'));
    } catch (e) {
      setCap(`⚠️ ${errMsg(e)}`);
    }
    setBusy(false);
  };
  return (
    <ToolCard
      id="tool-sounds"
      icon="🔊"
      title="Sons do Windows"
      what="Lista os programas com som e testa capturar um deles, do mesmo jeito que o 'Som do PC' do Trickster faz."
    >
      <button type="button" onClick={() => void refresh()} data-testid="btn-sessions">
        Atualizar lista
      </button>
      {err && <p className="error">⚠️ {err}</p>}
      {sessions && sessions.length === 0 && <p className="muted">Nenhum programa com som agora.</p>}
      {sessions && sessions.length > 0 && (
        <table className="small-table">
          <thead>
            <tr>
              <th />
              <th>Programa</th>
              <th>Tocando</th>
              <th>Obs.</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={`${s.pid}-${s.exe}`}>
                <td>
                  <input
                    type="radio"
                    name="tool-sound-pid"
                    checked={pid === s.pid}
                    onChange={() => setPid(s.pid)}
                    aria-label={s.exe}
                  />
                </td>
                <td>
                  {s.exe} <span className="muted small">({s.pid})</span>
                </td>
                <td>{s.peak > 0.001 ? `sim (${Math.round(s.peak * 100)}%)` : 'não'}</td>
                <td className="small">
                  {isAudioRouter(s.exe) ? 'repassa o som de todos (o Trickster ignora)' : ''}
                  {/trickster/i.test(s.exe) ? 'o próprio Trickster (ignorado)' : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {sessions && sessions.length > 0 && (
        <div className="row">
          <button type="button" disabled={!pid || busy} onClick={() => void capture()}>
            {busy ? 'Capturando 3 s…' : 'Capturar 3 s do marcado'}
          </button>
          {wav && <audio controls src={wav} />}
        </div>
      )}
      {cap && <p>{cap}</p>}
    </ToolCard>
  );
}

// ── 🌐 Rede ──────────────────────────────────────────────────────────────────

interface HeardRoom {
  name: string;
  owner: string;
  host: string;
  port: number;
  count: number;
  max: number;
  protocolVersion: number;
  compatible: boolean;
}
interface NetScan {
  radmin: string | null;
  rooms: HeardRoom[];
  portFree: boolean | null;
}

export function ToolNet() {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<NetScan | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const scan = async () => {
    setBusy(true);
    setErr(null);
    try {
      setRes(await call<NetScan>('tool:net-scan', { seconds: 6 }));
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  };
  return (
    <ToolCard
      id="tool-net"
      icon="🌐"
      title="Rede"
      what="Mostra seu endereço do Radmin, as salas que estão sendo anunciadas agora e se a porta da sala está livre."
    >
      <button type="button" disabled={busy} onClick={() => void scan()} data-testid="btn-net-scan">
        {busy ? 'Escutando a rede por 6 s…' : 'Procurar salas'}
      </button>
      {err && <p className="error">⚠️ {err}</p>}
      {res && (
        <div data-testid="net-result">
          <p>
            Radmin:{' '}
            {res.radmin ? (
              <b>{res.radmin}</b>
            ) : (
              '⚠️ não encontrado (o Radmin está aberto e conectado?)'
            )}
          </p>
          {res.portFree !== null && (
            <p>
              Porta da sala:{' '}
              {res.portFree
                ? '✅ livre (nenhuma sala aberta neste PC)'
                : 'ocupada (tem uma sala aberta neste PC — normal se o Trickster estiver com sala)'}
            </p>
          )}
          {res.rooms.length === 0 ? (
            <p className="muted">
              Nenhuma sala ouvida em 6 s. Se o amigo tem uma sala aberta e ela não aparece, os
              anúncios não estão chegando (Radmin ou firewall do PC dele).
            </p>
          ) : (
            <ul>
              {res.rooms.map((r) => (
                <li key={`${r.host}:${r.port}`}>
                  <b>{r.name}</b> — dono {r.owner}, {r.count}/{r.max} pessoas, em {r.host}:{r.port}
                  {r.compatible ? '' : ` ⚠️ versão diferente (protocolo ${r.protocolVersion})`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </ToolCard>
  );
}

// ── 👻 Fantasmas ─────────────────────────────────────────────────────────────

interface Procs {
  ok: boolean;
  processes?: { pid: number; memoryKb: number }[];
  error?: string;
}

export function ToolGhosts() {
  const [res, setRes] = useState<Procs | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const list = async () => {
    setMsg(null);
    try {
      setRes(await call<Procs>('tool:processes'));
    } catch (e) {
      setRes({ ok: false, error: errMsg(e) });
    }
  };
  const kill = async () => {
    setConfirm(false);
    try {
      const r = await call<{ ok: boolean; error?: string }>('tool:kill-tf');
      setMsg(r.ok ? '✅ Todos os Trickster foram encerrados.' : `⚠️ ${r.error ?? 'Não deu.'}`);
    } catch (e) {
      setMsg(`⚠️ ${errMsg(e)}`);
    }
    void list();
  };
  const n = res?.processes?.length ?? 0;
  return (
    <ToolCard
      id="tool-ghosts"
      icon="👻"
      title="Fantasmas"
      what="Mostra se o Trickster está rodando (inclusive escondido) e encerra todos com um clique. Não mexe em nenhum outro programa."
    >
      <button type="button" onClick={() => void list()} data-testid="btn-ghosts">
        Procurar
      </button>
      {res && !res.ok && <p className="error">⚠️ {res.error}</p>}
      {res?.ok && (
        <p data-testid="ghosts-result">
          {n === 0
            ? '✅ Nenhum Trickster rodando.'
            : `${n} processo(s) do Trickster rodando (${Math.round((res.processes ?? []).reduce((a, p) => a + p.memoryKb, 0) / 1024)} MB). Um programa aberto normal tem de 3 a 6.`}
        </p>
      )}
      {res?.ok && n > 0 && !confirm && (
        <button type="button" className="danger" onClick={() => setConfirm(true)}>
          Encerrar todos
        </button>
      )}
      {confirm && (
        <div className="confirm">
          <p>
            Encerrar <b>todos</b> os Trickster? Se tiver uma sala aberta, ela fecha para os amigos.
          </p>
          <div className="row">
            <button type="button" onClick={() => setConfirm(false)}>
              Cancelar
            </button>
            <button type="button" className="danger" onClick={() => void kill()}>
              Encerrar
            </button>
          </div>
        </div>
      )}
      {msg && <p>{msg}</p>}
    </ToolCard>
  );
}
