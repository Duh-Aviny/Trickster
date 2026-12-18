import workletUrl from './pcm-worklet.ts?worker&url';

/**
 * Motor de áudio da interface (um só para o programa todo):
 * - transforma os pedaços do "som do computador" numa trilha estéreo para a transmissão;
 * - mede o volume de qualquer som (microfone, voz dos amigos) para a detecção de voz e o
 *   anel dourado de quem fala.
 */

let ctx: AudioContext | null = null;

export function audioContext(): AudioContext {
  if (!ctx) ctx = new AudioContext({ sampleRate: 48_000, latencyHint: 'interactive' });
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

/** Medidor de volume de um som (em dB; -100 = silêncio). */
export interface Meter {
  db(): number;
  stop(): void;
}

export function createMeter(stream: MediaStream): Meter {
  const ac = audioContext();
  const src = ac.createMediaStreamSource(stream);
  const an = ac.createAnalyser();
  an.fftSize = 1_024;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  return {
    db: () => {
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      return rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100;
    },
    stop: () => {
      try {
        src.disconnect();
        an.disconnect();
      } catch {
        // já desligado
      }
    },
  };
}

/**
 * Trilha do "som do computador": recebe os pedaços de 20 ms vindos do processo principal e
 * vira uma trilha de áudio estéreo que vai junto com a tela.
 */
export class SystemAudioTrack {
  private node: AudioWorkletNode | null = null;
  private dest: MediaStreamAudioDestinationNode | null = null;
  private ready: Promise<MediaStreamTrack> | null = null;

  /** Cria (uma vez) e devolve a trilha. */
  track(): Promise<MediaStreamTrack> {
    if (!this.ready) {
      this.ready = (async () => {
        const ac = audioContext();
        await ac.audioWorklet.addModule(workletUrl);
        this.node = new AudioWorkletNode(ac, 'tf-pcm-player', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        this.dest = ac.createMediaStreamDestination();
        this.dest.channelCount = 2;
        this.node.connect(this.dest);
        const t = this.dest.stream.getAudioTracks()[0];
        if (!t) throw new Error('sem trilha de áudio');
        t.contentHint = 'music';
        return t;
      })();
      this.ready.catch(() => {
        this.ready = null;
      });
    }
    return this.ready;
  }

  feed(chunk: Uint8Array): void {
    if (!this.node) return;
    // Copia para um buffer próprio (o original pode ser reaproveitado) e entrega sem cópia extra.
    const copy = chunk.slice().buffer;
    this.node.port.postMessage(copy, [copy]);
  }

  /** Esvazia o que estava guardado (ao parar de transmitir). */
  reset(): void {
    this.node?.port.postMessage('reset');
  }
}
