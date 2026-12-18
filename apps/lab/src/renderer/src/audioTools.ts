/** Ferramentas de áudio da interface: tom de teste e medição de tom/nível. */

export const TEST_TONE_HZ = 1234;

export class TonePlayer {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode | null = null;

  start(freq = TEST_TONE_HZ, volume = 0.15): void {
    this.stop();
    this.ctx = new AudioContext({ sampleRate: 48000 });
    this.osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    this.osc.frequency.value = freq;
    this.osc.connect(gain).connect(this.ctx.destination);
    this.osc.start();
  }

  stop(): void {
    try {
      this.osc?.stop();
    } catch {
      /* já parado */
    }
    void this.ctx?.close();
    this.osc = null;
    this.ctx = null;
  }
}

/**
 * Fração da potência de um sinal que está perto de `freq`, a partir do espectro em dB
 * (AnalyserNode.getFloatFrequencyData). Função pura, testável.
 */
export function toneFraction(
  dbBins: Float32Array,
  sampleRate: number,
  fftSize: number,
  freq: number,
): number {
  const binHz = sampleRate / fftSize;
  const center = Math.round(freq / binHz);
  let tone = 0;
  let total = 0;
  for (let i = 2; i < dbBins.length; i++) {
    const db = dbBins[i]!;
    if (!Number.isFinite(db)) continue;
    const p = Math.pow(10, db / 10);
    total += p;
    if (Math.abs(i - center) <= 2) tone += p;
  }
  return total <= 0 ? 0 : tone / total;
}

/** Mede um MediaStream por alguns segundos: fração do tom de teste e nível médio. */
export async function measureStream(
  stream: MediaStream,
  seconds: number,
  freq = TEST_TONE_HZ,
): Promise<{ toneRatio: number; rms: number; peak: number; samples: number }> {
  const ctx = new AudioContext({ sampleRate: 48000 });
  const src = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 16384;
  analyser.smoothingTimeConstant = 0;
  const mute = ctx.createGain();
  mute.gain.value = 0; // não reproduz (evita eco), mas mantém o grafo ativo
  src.connect(analyser).connect(mute).connect(ctx.destination);

  const freqData = new Float32Array(analyser.frequencyBinCount);
  const timeData = new Float32Array(analyser.fftSize);
  let ratioSum = 0;
  let rmsSum = 0;
  let peak = 0;
  let n = 0;
  const end = performance.now() + seconds * 1000;
  while (performance.now() < end) {
    await new Promise((r) => setTimeout(r, 200));
    analyser.getFloatFrequencyData(freqData);
    analyser.getFloatTimeDomainData(timeData);
    let acc = 0;
    for (const v of timeData) {
      acc += v * v;
      peak = Math.max(peak, Math.abs(v));
    }
    const rms = Math.sqrt(acc / timeData.length);
    rmsSum += rms;
    ratioSum += rms > 1e-4 ? toneFraction(freqData, ctx.sampleRate, analyser.fftSize, freq) : 0;
    n++;
  }
  await ctx.close();
  return { toneRatio: n ? ratioSum / n : 0, rms: n ? rmsSum / n : 0, peak, samples: n };
}

/** Grava um MediaStream de áudio (webm/opus) por alguns segundos. */
export function recordStream(stream: MediaStream, seconds: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const rec = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    rec.onerror = () => reject(new Error('Falha na gravação'));
    rec.onstop = () => resolve(new Blob(chunks, { type: 'audio/webm' }));
    rec.start(250);
    setTimeout(() => rec.stop(), seconds * 1000);
  });
}
