import { PCM_CHUNK_BYTES, type AudioAppsState } from '@tf/protocol';
import { buildAppList, ChunkAssembler, type AudioSession } from './apps';

/**
 * Motor do "Som do computador" (Etapa 5): enquanto a pessoa transmite a tela com o som
 * ligado, olha quais programas têm som, aplica a escolha dela (mesa de som) e mantém o
 * tf-audio capturando só os marcados. O som chega em pedaços de 20 ms e vai para a
 * interface, que o coloca na transmissão.
 *
 * 0.4.6: com a mesa de som aberta (janela "Começar a transmitir" ou aba Som) a lista também
 * é atualizada — só a lista, sem capturar nada — e cada programa ganha nome bonito, ícone e
 * a barrinha de volume.
 */

export interface StreamHandle {
  stop(): void;
}

export interface AppAudioDeps {
  /** Este computador consegue separar o som por programa (Windows + tf-audio presente). */
  available: boolean;
  listSessions(): Promise<AudioSession[] | null>;
  startStream(
    pids: number[],
    onData: (data: Buffer) => void,
    onEnd: (reason: string) => void,
  ): StreamHandle;
  /** Processos do próprio Trickster (nunca capturados). */
  ownPids(): ReadonlySet<number>;
  getPrefs(): Record<string, boolean>;
  setPref(exe: string, send: boolean): void;
  onState(state: AudioAppsState): void;
  onPcm(chunk: Uint8Array): void;
  /** Ícone do programa (data:image/png). Opcional (testes). */
  getIcon?(path: string): Promise<string>;
  log: { info(m: string, e?: unknown): void; warn(m: string, e?: unknown): void };
  pollMs?: number;
}

/** Falhas seguidas da captura antes de desistir até a próxima transmissão. */
const MAX_FAILURES = 3;

export const AUDIO_PROBLEMS = {
  unavailable: 'Este computador não consegue separar o som por programa.',
  sessions: 'Não foi possível ler os programas com som do Windows.',
  capture: 'A captura do som parou. Pare e transmita de novo para tentar outra vez.',
} as const;

export class AppAudioEngine {
  private sharing = false;
  private preview = false;
  private enabled = true;
  private readonly icons = new Map<string, string>();
  private readonly iconsPending = new Set<string>();
  private apps: AudioAppsState['apps'] = [];
  private problem: string | null = null;
  private stream: StreamHandle | null = null;
  private streamKey = '';
  private failures = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private readonly chunks = new ChunkAssembler(PCM_CHUNK_BYTES);

  constructor(private readonly deps: AppAudioDeps) {
    if (!deps.available) this.problem = AUDIO_PROBLEMS.unavailable;
  }

  state(): AudioAppsState {
    return {
      available: this.deps.available,
      enabled: this.enabled,
      active: this.isCapturing(),
      apps: this.apps,
      problem: this.problem,
    };
  }

  /** Começou/parou de transmitir a tela. */
  setSharing(sharing: boolean): void {
    if (this.sharing === sharing) return;
    this.sharing = sharing;
    if (sharing) this.failures = 0;
    this.refreshRunning();
  }

  /** Mesa de som aberta/fechada: só lista os programas, sem capturar. */
  setPreview(preview: boolean): AudioAppsState {
    if (this.preview !== preview) {
      this.preview = preview;
      this.refreshRunning();
    }
    return this.state();
  }

  setEnabled(enabled: boolean): AudioAppsState {
    this.enabled = enabled;
    this.refreshRunning();
    return this.state();
  }

  /** Marca/desmarca um programa (fica lembrado) e aplica na hora. */
  async setApp(exe: string, send: boolean): Promise<AudioAppsState> {
    this.deps.setPref(exe, send);
    this.apps = this.apps.map((a) => (a.exe === exe ? { ...a, sending: send } : a));
    if (this.isListing()) await this.poll();
    else this.emit();
    return this.state();
  }

  /** Para tudo (programa fechando). */
  shutdown(): void {
    this.sharing = false;
    this.preview = false;
    this.refreshRunning();
  }

  /** Uma conferência dos programas com som. Pública para os testes. */
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const sessions = await this.deps.listSessions();
      if (!this.isListing()) return;
      if (!sessions) {
        this.problem = AUDIO_PROBLEMS.sessions;
        this.emit();
        return;
      }
      if (this.problem === AUDIO_PROBLEMS.sessions) this.problem = null;
      const { apps, paths, pids } = buildAppList(
        sessions,
        this.deps.getPrefs(),
        this.deps.ownPids(),
      );
      this.apps = apps.map((a) => ({ ...a, icon: this.icons.get(a.exe) ?? '' }));
      this.loadIcons(paths);
      if (this.isCapturing()) this.applyPids(pids);
      else this.stopStream();
      this.emit();
    } finally {
      this.polling = false;
    }
  }

  /** Capturando de verdade: transmitindo, com o som ligado e sem falhas demais. */
  private isCapturing(): boolean {
    return this.deps.available && this.sharing && this.enabled && this.failures < MAX_FAILURES;
  }

  /** Atualizando a lista: capturando, ou com a mesa de som aberta. */
  private isListing(): boolean {
    return this.isCapturing() || (this.deps.available && this.preview);
  }

  private refreshRunning(): void {
    if (this.isListing()) {
      // Mesa aberta: atualiza mais rápido, para a barrinha de volume acompanhar o som.
      const ms = this.preview ? (this.deps.pollMs ?? 2_000) / 2 : (this.deps.pollMs ?? 2_000);
      if (this.timer && this.timerMs !== ms) {
        clearInterval(this.timer);
        this.timer = null;
      }
      if (!this.timer) {
        this.timer = setInterval(() => void this.poll(), ms);
        this.timer.unref?.();
        this.timerMs = ms;
      }
      if (!this.isCapturing()) this.stopStream();
      void this.poll();
    } else {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.stopStream();
      if (!this.sharing && !this.preview) this.apps = [];
      this.emit();
    }
  }

  private timerMs = 0;

  /** Busca os ícones que ainda não tem (uma vez por programa) e avisa quando chegam. */
  private loadIcons(paths: Record<string, string>): void {
    const get = this.deps.getIcon;
    if (!get) return;
    for (const [exe, path] of Object.entries(paths)) {
      if (this.icons.has(exe) || this.iconsPending.has(exe)) continue;
      this.iconsPending.add(exe);
      void get(path)
        .catch(() => '')
        .then((icon) => {
          this.iconsPending.delete(exe);
          this.icons.set(exe, icon.length <= 40_000 ? icon : '');
          if (!icon) return;
          this.apps = this.apps.map((a) => (a.exe === exe ? { ...a, icon } : a));
          this.emit();
        });
    }
  }

  private applyPids(pids: number[]): void {
    const key = pids.join(',');
    if (key === this.streamKey && (this.stream || pids.length === 0)) return;
    this.stopStream();
    this.streamKey = key;
    if (pids.length === 0) return;
    this.deps.log.info('[som] capturando programas', { quantos: pids.length });
    const handle = this.deps.startStream(
      pids,
      (data) => {
        if (this.stream !== handle) return;
        for (const chunk of this.chunks.push(data)) this.deps.onPcm(chunk);
      },
      (reason) => {
        if (this.stream !== handle) return;
        this.stream = null;
        this.streamKey = '';
        this.failures++;
        this.deps.log.warn('[som] a captura parou', { reason, falhas: this.failures });
        if (this.failures >= MAX_FAILURES) {
          this.problem = AUDIO_PROBLEMS.capture;
          this.refreshRunning();
        }
        this.emit();
      },
    );
    this.stream = handle;
  }

  private stopStream(): void {
    const s = this.stream;
    this.stream = null;
    this.streamKey = '';
    this.chunks.reset();
    s?.stop();
  }

  private emit(): void {
    this.deps.onState(this.state());
  }
}
