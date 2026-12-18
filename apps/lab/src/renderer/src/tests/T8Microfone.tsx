import { useState } from 'react';
import { errMsg, saveBlob, saveResult, sleep } from '../api';
import { measureStream, recordStream } from '../audioTools';
import { Card, Prompt } from '../Card';
import type { TestStatus } from '../../../main/contract';

interface Take {
  label: string;
  url: string;
  rms: number;
  peak: number;
  settings: MediaTrackSettings;
}

async function take(
  deviceId: string,
  processing: boolean,
): Promise<{ blob: Blob; rms: number; peak: number; settings: MediaTrackSettings }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      echoCancellation: processing,
      noiseSuppression: processing,
      autoGainControl: processing,
    },
  });
  try {
    const settings = stream.getAudioTracks()[0]!.getSettings();
    const [blob, m] = await Promise.all([recordStream(stream, 5), measureStream(stream, 5)]);
    return { blob, rms: m.rms, peak: m.peak, settings };
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

export function T8Microfone() {
  const [status, setStatus] = useState<TestStatus | 'rodando' | null>(null);
  const [summary, setSummary] = useState('');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [takes, setTakes] = useState<Take[]>([]);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDevices = async () => {
    setError(null);
    try {
      // Pedir o microfone uma vez libera os nomes dos dispositivos.
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      const list = (await navigator.mediaDevices.enumerateDevices()).filter(
        (d) => d.kind === 'audioinput',
      );
      setDevices(list);
      const vm = list.find((d) => /voicemeeter|vb-audio/i.test(d.label));
      setDeviceId(
        vm?.deviceId ??
          list.find((d) => d.deviceId === 'default')?.deviceId ??
          list[0]?.deviceId ??
          '',
      );
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const record = async () => {
    setError(null);
    setStatus('rodando');
    const out: Take[] = [];
    try {
      for (const [processing, label, file] of [
        [false, 'Sem tratamento do programa', 't8-sem-tratamento.webm'],
        [true, 'Com tratamento do programa', 't8-com-tratamento.webm'],
      ] as const) {
        for (let n = 3; n > 0; n--) {
          setPrompt(`${label}: comece a falar em ${n}…`);
          await sleep(1000);
        }
        setPrompt(`${label}: fale agora — "um, dois, três, testando o Trickster" (5 segundos)`);
        const t = await take(deviceId, processing);
        await saveBlob(file, t.blob);
        out.push({
          label,
          url: URL.createObjectURL(t.blob),
          rms: t.rms,
          peak: t.peak,
          settings: t.settings,
        });
        setTakes([...out]);
      }
      setPrompt(null);
      setStatus('info');
      setSummary('Gravações prontas. Ouça as duas e diga qual ficou melhor.');
    } catch (err) {
      setPrompt(null);
      setError(errMsg(err));
      setStatus('falhou');
      await saveResult('t8-microfone', 'falhou', `erro: ${errMsg(err)}`, {});
    }
  };

  const choose = async (choice: 'sem' | 'com' | 'iguais') => {
    const device = devices.find((d) => d.deviceId === deviceId)?.label ?? deviceId;
    const text = `microfone: ${device} · preferido: ${choice === 'sem' ? 'SEM tratamento' : choice === 'com' ? 'COM tratamento' : 'iguais'}`;
    setSummary(text);
    await saveResult('t8-microfone', 'info', text, {
      device,
      choice,
      takes: takes.map(({ label, rms, peak, settings }) => ({ label, rms, peak, settings })),
    });
  };

  return (
    <Card
      id="t8"
      title="8. Microfone (Voicemeeter)"
      what="Grava 5 segundos SEM e 5 segundos COM o tratamento de som do programa. Você ouve e diz qual ficou melhor — o Voicemeeter já trata o seu microfone."
      status={status}
      summary={summary}
    >
      <ol className="steps">
        <li>
          <button type="button" onClick={() => void loadDevices()}>
            Mostrar microfones
          </button>
          {devices.length > 0 && (
            <select
              aria-label="Microfone"
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
            >
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || d.deviceId}
                </option>
              ))}
            </select>
          )}
        </li>
        <li>
          <button type="button" disabled={!devices.length} onClick={() => void record()}>
            Gravar as duas versões
          </button>
        </li>
      </ol>
      {prompt && <Prompt>{prompt}</Prompt>}
      {takes.map((t) => (
        <div key={t.label} className="take">
          <strong>{t.label}</strong> (volume médio {(t.rms * 100).toFixed(1)}%, pico{' '}
          {(t.peak * 100).toFixed(0)}%)
          <audio controls src={t.url} aria-label={`Ouvir: ${t.label}`} />
        </div>
      ))}
      {takes.length === 2 && (
        <div className="choice">
          Qual ficou melhor?{' '}
          <button type="button" onClick={() => void choose('sem')}>
            Sem tratamento
          </button>{' '}
          <button type="button" onClick={() => void choose('com')}>
            Com tratamento
          </button>{' '}
          <button type="button" onClick={() => void choose('iguais')}>
            Iguais
          </button>
        </div>
      )}
      {error && <p className="error">⚠️ {error}</p>}
    </Card>
  );
}
