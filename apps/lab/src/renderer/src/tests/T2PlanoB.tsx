import { useState } from 'react';
import { errMsg, saveResult, sleep } from '../api';
import { TonePlayer, measureStream } from '../audioTools';
import { Card } from '../Card';
import type { TestStatus } from '../../../main/contract';

type Measure = Awaited<ReturnType<typeof measureStream>> & {
  settings: MediaTrackSettings | null;
  hasAudio: boolean;
};
const tone = new TonePlayer();

async function captureAndMeasure(restrictOwnAudio: boolean): Promise<Measure> {
  const constraints = { video: true, audio: { restrictOwnAudio } as MediaTrackConstraints };
  const stream = await navigator.mediaDevices.getDisplayMedia(constraints);
  try {
    const track = stream.getAudioTracks()[0];
    if (!track)
      return { toneRatio: 0, rms: 0, peak: 0, samples: 0, settings: null, hasAudio: false };
    const m = await measureStream(new MediaStream([track]), 3);
    return { ...m, settings: track.getSettings(), hasAudio: true };
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

export function T2PlanoB() {
  const [status, setStatus] = useState<TestStatus | 'rodando' | null>(null);
  const [summary, setSummary] = useState('');
  const [details, setDetails] = useState<unknown>(undefined);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setError(null);
    setStatus('rodando');
    const supported = navigator.mediaDevices.getSupportedConstraints() as Record<string, boolean>;
    try {
      tone.start();
      await sleep(500);
      const withRestrict = await captureAndMeasure(true);
      const without = await captureAndMeasure(false);
      tone.stop();
      const captured = without.hasAudio && without.rms > 1e-4;
      const excludes = withRestrict.toneRatio < 0.05 && without.toneRatio > 0.2;
      const st: TestStatus = captured && excludes ? 'ok' : captured ? 'parcial' : 'falhou';
      const text = !captured
        ? 'não capturou o som do sistema'
        : `captura do som do sistema funcionou; tirar o som do próprio app ${excludes ? 'FUNCIONOU' : 'NÃO funcionou'} (apito com filtro ${(withRestrict.toneRatio * 100).toFixed(1)}%, sem filtro ${(without.toneRatio * 100).toFixed(0)}%)`;
      const d = {
        supportedRestrictOwnAudio: !!supported['restrictOwnAudio'],
        withRestrict,
        without,
      };
      setDetails(d);
      setStatus(st);
      setSummary(text);
      await saveResult('t2-som-plano-b', st, text, d);
    } catch (err) {
      tone.stop();
      setError(errMsg(err));
      setStatus('falhou');
      await saveResult('t2-som-plano-b', 'falhou', `erro: ${errMsg(err)}`, { supported });
    }
  };

  return (
    <Card
      id="t2"
      title="2. Plano B do som"
      what="Testa o jeito mais simples (pegar todo o som do computador) e vê se dá para tirar o som do próprio programa."
      status={status}
      summary={summary}
      details={details}
    >
      <button type="button" onClick={() => void run()}>
        Rodar teste (automático)
      </button>{' '}
      <span className="muted">Também toca um apito por uns 7 segundos.</span>
      {error && <p className="error">⚠️ {error}</p>}
    </Card>
  );
}
