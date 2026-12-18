import { useState } from 'react';
import { call, errMsg, saveResult, type Tool } from '../api';
import { Card } from '../Card';
import type { TestStatus } from '../../../main/contract';

interface RadminResult {
  found: boolean;
  radmin?: { name: string; address: string };
  interfaces: { name: string; address: string }[];
  bind?: {
    ws: { ok: boolean; error?: string; port?: number };
    udp: { ok: boolean; error?: string };
  };
}

export function T6Radmin() {
  const [status, setStatus] = useState<TestStatus | 'rodando' | null>(null);
  const [summary, setSummary] = useState('');
  const [details, setDetails] = useState<unknown>(undefined);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setError(null);
    setStatus('rodando');
    try {
      const r = await call<RadminResult>('lab:radmin');
      let st: TestStatus;
      let text: string;
      if (!r.found) {
        st = 'falhou';
        text = 'Radmin não encontrado (o Radmin VPN está ligado?)';
      } else if (r.bind?.ws.ok) {
        st = 'ok';
        text = `Radmin encontrado (${r.radmin!.address}); ponto de encontro abriu e respondeu; envio de aviso na rede ${r.bind.udp.ok ? 'ok' : 'falhou'} (receber precisa do amigo)`;
      } else {
        st = 'parcial';
        text = `Radmin encontrado (${r.radmin!.address}), mas o ponto de encontro não abriu: ${r.bind?.ws.error ?? '?'}`;
      }
      setDetails(r);
      setStatus(st);
      setSummary(text);
      await saveResult('t6-radmin', st, text, r);
    } catch (err) {
      setError(errMsg(err));
      setStatus('falhou');
      await saveResult('t6-radmin', 'falhou', `erro: ${errMsg(err)}`, {});
    }
  };

  return (
    <Card
      id="t6"
      title="6. Radmin no seu PC"
      what="Procura o seu endereço do Radmin e testa abrir o 'ponto de encontro' nele."
      status={status}
      summary={summary}
      details={details}
    >
      <p className="muted">
        Deixe o Radmin VPN ligado. Se o Windows perguntar se permite o acesso à rede, clique em{' '}
        <strong>Permitir</strong>.
      </p>
      <button type="button" onClick={() => void run()}>
        Rodar teste
      </button>
      {error && <p className="error">⚠️ {error}</p>}
    </Card>
  );
}

interface Devices {
  render: { name: string; default: boolean }[];
  capture: { name: string; default: boolean }[];
}

export function T7Dispositivos() {
  const [status, setStatus] = useState<TestStatus | 'rodando' | null>(null);
  const [summary, setSummary] = useState('');
  const [devices, setDevices] = useState<Devices | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setError(null);
    setStatus('rodando');
    try {
      const r = await call<Tool<Devices>>('lab:audio-devices');
      if (!r.ok) throw new Error(r.error);
      setDevices(r.data);
      const all = [...r.data.render, ...r.data.capture].map((d) => d.name).join(' | ');
      const fx = /fxsound/i.test(all);
      const vm = /voicemeeter|vb-audio/i.test(all);
      const defOut = r.data.render.find((d) => d.default)?.name ?? '?';
      const defIn = r.data.capture.find((d) => d.default)?.name ?? '?';
      const text = `saída padrão: ${defOut} · microfone padrão: ${defIn} · FxSound ${fx ? 'detectado' : 'não detectado'} · Voicemeeter ${vm ? 'detectado' : 'não detectado'}`;
      setStatus('info');
      setSummary(text);
      await saveResult('t7-dispositivos', 'info', text, {
        ...r.data,
        fxsound: fx,
        voicemeeter: vm,
      });
    } catch (err) {
      setError(errMsg(err));
      setStatus(errMsg(err).includes('só no Windows') ? 'indisponivel' : 'falhou');
      await saveResult('t7-dispositivos', 'falhou', `erro: ${errMsg(err)}`, {});
    }
  };

  return (
    <Card
      id="t7"
      title="7. FxSound e Voicemeeter"
      what="Lista os seus dispositivos de som para entender como o FxSound e o Voicemeeter estão ligados. (O efeito deles na captura aparece no teste 1.)"
      status={status}
      summary={summary}
      details={devices ?? undefined}
    >
      <button type="button" onClick={() => void run()}>
        Rodar teste
      </button>
      {devices && (
        <div className="cols">
          <div>
            <strong>Saídas (onde você ouve)</strong>
            <ul>
              {devices.render.map((d) => (
                <li key={d.name}>
                  {d.name} {d.default && '⭐ padrão'}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <strong>Entradas (microfones)</strong>
            <ul>
              {devices.capture.map((d) => (
                <li key={d.name}>
                  {d.name} {d.default && '⭐ padrão'}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {error && <p className="error">⚠️ {error}</p>}
    </Card>
  );
}
