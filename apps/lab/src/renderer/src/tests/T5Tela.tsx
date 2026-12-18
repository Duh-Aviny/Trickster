import { useRef, useState } from 'react';
import { errMsg, saveResult, sleep } from '../api';
import { Card } from '../Card';
import type { TestStatus } from '../../../main/contract';

/** Envia a tela para si mesmo (duas conexões WebRTC locais) e lê as estatísticas reais. */
async function loopbackEncode(stream: MediaStream, preferH264: boolean) {
  const a = new RTCPeerConnection();
  const b = new RTCPeerConnection();
  a.onicecandidate = (e) => e.candidate && void b.addIceCandidate(e.candidate);
  b.onicecandidate = (e) => e.candidate && void a.addIceCandidate(e.candidate);
  const track = stream.getVideoTracks()[0]!;
  track.contentHint = 'detail';
  const tx = a.addTransceiver(track, { direction: 'sendonly' });
  const caps = RTCRtpSender.getCapabilities('video')?.codecs ?? [];
  if (preferH264) {
    const h264 = caps.filter((c) => c.mimeType.toLowerCase() === 'video/h264');
    const rest = caps.filter((c) => c.mimeType.toLowerCase() !== 'video/h264');
    if (h264.length) tx.setCodecPreferences([...h264, ...rest]);
  }
  const offer = await a.createOffer();
  await a.setLocalDescription(offer);
  await b.setRemoteDescription(offer);
  const answer = await b.createAnswer();
  await b.setLocalDescription(answer);
  await a.setRemoteDescription(answer);
  await sleep(6000);
  const out: Record<string, unknown> = {};
  const sendStats = await a.getStats();
  sendStats.forEach((s) => {
    if (s.type === 'outbound-rtp' && s.kind === 'video') {
      Object.assign(out, {
        encoderImplementation: s.encoderImplementation,
        powerEfficientEncoder: s.powerEfficientEncoder,
        frameWidth: s.frameWidth,
        frameHeight: s.frameHeight,
        framesPerSecond: s.framesPerSecond,
        qualityLimitationReason: s.qualityLimitationReason,
        codecId: s.codecId,
      });
    }
  });
  sendStats.forEach((s) => {
    if (s.type === 'codec' && s.id === out['codecId']) out['codec'] = s.mimeType;
  });
  const recvStats = await b.getStats();
  recvStats.forEach((s) => {
    if (s.type === 'inbound-rtp' && s.kind === 'video') {
      Object.assign(out, {
        decoderImplementation: s.decoderImplementation,
        powerEfficientDecoder: s.powerEfficientDecoder,
        framesDecoded: s.framesDecoded,
      });
    }
  });
  a.close();
  b.close();
  return { ...out, availableCodecs: [...new Set(caps.map((c) => c.mimeType))] };
}

export function T5Tela() {
  const [status, setStatus] = useState<TestStatus | 'rodando' | null>(null);
  const [summary, setSummary] = useState('');
  const [details, setDetails] = useState<unknown>(undefined);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const run = async () => {
    setError(null);
    setStatus('rodando');
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: 1280, height: 720, frameRate: 30 },
        audio: false,
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play();
      }
      const settings = stream.getVideoTracks()[0]?.getSettings();
      const r = (await loopbackEncode(stream, true)) as Record<string, unknown>;
      const h264 = String(r['codec'] ?? '').toLowerCase() === 'video/h264';
      const hw = r['powerEfficientEncoder'] === true;
      const st: TestStatus =
        h264 && hw ? 'ok' : Number(r['framesDecoded'] ?? 0) > 0 ? 'parcial' : 'falhou';
      const text = `captura ${settings?.width}×${settings?.height}; codec ${String(r['codec'] ?? '?')} via ${String(r['encoderImplementation'] ?? '?')} (${hw ? 'placa de vídeo' : 'processador'}); ${String(r['framesPerSecond'] ?? '?')} quadros/s`;
      const d = { settings, ...r };
      setDetails(d);
      setStatus(st);
      setSummary(text);
      await saveResult('t5-tela-video', st, text, d);
    } catch (err) {
      setError(errMsg(err));
      setStatus('falhou');
      await saveResult('t5-tela-video', 'falhou', `erro: ${errMsg(err)}`, {});
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
    }
  };

  return (
    <Card
      id="t5"
      title="5. Tela e placa de vídeo"
      what="Captura a sua tela principal e vê se a placa de vídeo ajuda a comprimir a imagem (fica mais leve e com menos atraso)."
      status={status}
      summary={summary}
      details={details}
    >
      <button type="button" onClick={() => void run()}>
        Rodar teste (automático, ~8 s)
      </button>
      <video ref={videoRef} className="preview" muted playsInline aria-label="Prévia da captura" />
      {error && <p className="error">⚠️ {error}</p>}
    </Card>
  );
}
