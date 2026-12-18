import { useEffect, useRef } from 'react';
import { useAppStore } from '../store';

/** Um <audio> invisível tocando um som recebido, com volume e mudo. */
function HiddenAudio({
  stream,
  volume,
  muted,
  testId,
}: {
  stream: MediaStream;
  volume: number;
  muted: boolean;
  testId: string;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const a = ref.current;
    if (!a) return;
    if (a.srcObject !== stream) a.srcObject = stream;
    a.play?.()?.catch(() => {});
  }, [stream]);
  useEffect(() => {
    const a = ref.current;
    if (!a) return;
    a.volume = Math.max(0, Math.min(1, volume));
    a.muted = muted;
  }, [volume, muted]);
  useEffect(() => {
    const a = ref.current;
    return () => {
      if (a) a.srcObject = null;
    };
  }, []);
  return <audio ref={ref} autoPlay data-testid={testId} />;
}

/**
 * Tudo que se ouve da sala: a voz de cada amigo e o som do computador das telas que eu assisto.
 * Fica no topo da janela (não some ao abrir as Configurações). Ensurdecido = tudo mudo.
 * A voz toca por <audio> de propósito: é o que o anti-eco do Chromium usa como referência.
 */
export function RoomAudio() {
  const peers = useAppStore((s) => s.voice.peers);
  const deaf = useAppStore((s) => s.voice.mic === 'deaf');
  const members = useAppStore((s) => s.net.room?.members);
  const watching = useAppStore((s) => s.rtc.watching);
  const fullId = useAppStore((s) => s.fullId);
  const volumes = useAppStore((s) => s.volumes);
  const nameOf = (id: string) => members?.find((m) => m.id === id)?.name ?? '';
  return (
    <div className="room-audio" aria-hidden="true">
      {peers.map((p) =>
        p.stream ? (
          <HiddenAudio
            key={p.id}
            stream={p.stream}
            volume={volumes[nameOf(p.id)]?.voice ?? 1}
            muted={deaf}
            testId="voice-audio"
          />
        ) : null,
      )}
      {/* 0.4.13: o som do computador de cada tela aberta (até 4); cada um com o seu volume.
          Na tela cheia de outra pessoa, as demais ficam mudas (pausadas). */}
      {watching.map((w) =>
        w.stream && w.stream.getAudioTracks().length > 0 ? (
          <HiddenAudio
            key={`tela-${w.sharerId}`}
            stream={w.stream}
            volume={volumes[nameOf(w.sharerId)]?.system ?? 1}
            muted={deaf || (fullId !== null && fullId !== w.sharerId)}
            testId="system-audio"
          />
        ) : null,
      )}
    </div>
  );
}
