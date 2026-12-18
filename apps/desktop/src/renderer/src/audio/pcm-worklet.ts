/**
 * Tocador do "som do computador" dentro do motor de áudio (AudioWorklet).
 * Recebe pedaços de PCM (16 bits, estéreo, 48 kHz) e devolve um fluxo contínuo, com um
 * colchão pequeno (60 ms) para não estalar e um teto (300 ms) para não acumular atraso.
 * Roda no processo de áudio do Chromium: sem DOM, sem rede.
 */

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const CAPACITY = 48_000; // 1 s
const START_FRAMES = 2_880; // 60 ms
const MAX_FRAMES = 14_400; // 300 ms
const TRIM_TO_FRAMES = 4_800; // 100 ms

class PcmPlayer extends AudioWorkletProcessor {
  private readonly left = new Float32Array(CAPACITY);
  private readonly right = new Float32Array(CAPACITY);
  private readPos = 0;
  private writePos = 0;
  private count = 0;
  private playing = false;

  constructor() {
    super();
    this.port.onmessage = (ev: MessageEvent<ArrayBuffer | 'reset'>) => {
      if (ev.data === 'reset') {
        this.readPos = this.writePos = this.count = 0;
        this.playing = false;
        return;
      }
      this.write(new Int16Array(ev.data));
    };
  }

  private write(pcm: Int16Array): void {
    const frames = pcm.length >> 1;
    for (let i = 0; i < frames; i++) {
      this.left[this.writePos] = (pcm[i * 2] ?? 0) / 32_768;
      this.right[this.writePos] = (pcm[i * 2 + 1] ?? 0) / 32_768;
      this.writePos = (this.writePos + 1) % CAPACITY;
      if (this.count < CAPACITY) this.count++;
      else this.readPos = (this.readPos + 1) % CAPACITY;
    }
    if (this.count > MAX_FRAMES) {
      const drop = this.count - TRIM_TO_FRAMES;
      this.readPos = (this.readPos + drop) % CAPACITY;
      this.count -= drop;
    }
    if (!this.playing && this.count >= START_FRAMES) this.playing = true;
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const l = out?.[0];
    const r = out?.[1] ?? l;
    if (!l || !r) return true;
    const n = l.length;
    if (!this.playing || this.count < n) {
      l.fill(0);
      r.fill(0);
      if (this.count === 0) this.playing = false;
      return true;
    }
    for (let i = 0; i < n; i++) {
      l[i] = this.left[this.readPos] ?? 0;
      r[i] = this.right[this.readPos] ?? 0;
      this.readPos = (this.readPos + 1) % CAPACITY;
    }
    this.count -= n;
    return true;
  }
}

void sampleRate;
registerProcessor('tf-pcm-player', PcmPlayer);
