import { create } from 'zustand';
import {
  closeFloatWindow,
  loadFloatOpacity,
  openControlOverlayWindow,
  openFloatWindow,
  openSeparateWindow,
  saveFloatOpacity,
} from './float';
import { reducedMotion, setMotionEnabled } from './components/mesaMotion';
import {
  CHAT_HISTORY_MAX,
  CONTROL_MAX_BATCH,
  CONTROL_REQUEST_TIMEOUT_MS,
  CONTROL_RETRY_COOLDOWN_MS,
  controlInputSchema,
  controlStatusSchema,
  type ControlEndReason,
  type ControlInput,
  type ControlState,
  type SignalData,
} from '@tf/protocol';
import type {
  AvatarCrop,
  ActionResult,
  AppInfo,
  AudioAppsState,
  AudioSettingsPatch,
  ChatEvent,
  ChatMessage,
  IpcResult,
  MicState,
  NetSnapshot,
  Settings,
  UpdateState,
  ViewPrefs,
} from '@tf/protocol';
import { createMeter, SystemAudioTrack } from './audio/hub';
import { configureUiSounds, playUiSound, soundsForSnapshot } from './audio/ui-sounds';
import { VoiceManager, type VoiceView } from './audio/voice';
import { t } from './i18n/pt-BR';
import { MAX_HEIGHT, RtcManager, type RtcView, type ShareCap } from './rtc';

export type ViewQuality = 'auto' | 1080 | 720 | 480;

/** 0.4.12: seções da janela de Ajustes (não há mais páginas: o meio é o Início ou a sala). */
export type SettingsSection = 'perfil' | 'som' | 'rede' | 'visual' | 'sobre';

type InfoState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; info: AppInfo }
  | { status: 'error' };

type SettingsState =
  { status: 'loading' } | { status: 'ready'; data: Settings } | { status: 'error' };

export interface LocalNotice {
  key: string;
  kind: 'info' | 'error';
  text: string;
}

export const EMPTY_SNAPSHOT: NetSnapshot = {
  network: { ip: null },
  discovered: [],
  people: [],
  mode: 'idle',
  room: null,
  knocking: null,
  knocks: [],
  notice: null,
};

const EMPTY_RTC: RtcView = { share: null, viewers: [], watching: [] };

export const EMPTY_VOICE: VoiceView = {
  inRoom: false,
  mic: 'on',
  micError: null,
  speaking: false,
  micDb: -100,
  micSilent: false,
  peers: [],
};

export const EMPTY_APP_AUDIO: AudioAppsState = {
  available: false,
  enabled: true,
  active: false,
  apps: [],
  problem: null,
};

/** Volume de cada amigo (0 a 1): voz e som do computador. Guardado pelo nome. */
export interface PersonVolume {
  voice: number;
  system: number;
}
const VOLUMES_KEY = 'tf.volumes';

/**
 * Painel da direita (0.4.6): aberto/recolhido e qual aba. 0.5.0: Chat (só dentro de uma sala)
 * e Rede (quem está online).
 */
export type RightTab = 'som' | 'rede' | 'chat';

/** 0.5.0: mensagem minha ainda indo para a sala (ou que falhou). */
export interface PendingChat {
  cid: string;
  text: string;
  files: File[];
  mentions: string[];
  reply: ChatMessage | null;
  status: 'sending' | 'failed';
  /** Quanto dos arquivos já foi (0 a 1). */
  progress: number;
  error: string | null;
  at: number;
}

export interface ChatState {
  messages: ChatMessage[];
  pending: PendingChat[];
  /** Quem está digitando → até quando (ms). */
  typing: Record<string, number>;
  /** Mensagens novas que chegaram sem eu estar olhando o chat. */
  unread: number;
  /** Alguma delas me marcou com @. */
  mentioned: boolean;
  /** Respondendo a esta mensagem. */
  replyTo: ChatMessage | null;
}

export const EMPTY_CHAT: ChatState = {
  messages: [],
  pending: [],
  typing: {},
  unread: 0,
  mentioned: false,
  replyTo: null,
};

/** Pedaço de arquivo mandado por vez para o processo principal. */
const UPLOAD_CHUNK = 2 * 1024 * 1024;
export interface RightPanelState {
  open: boolean;
  tab: RightTab;
}
const RIGHT_KEY = 'tf.rightPanel';

/** Larguras das colunas arrastadas pela pessoa (0.4.7). null = tamanho padrão. */
export interface ColumnWidths {
  side: number | null;
  right: number | null;
}
const LAYOUT_KEY = 'tf.layout';
/** Limites (pixels) para nenhuma coluna sumir com o meio da tela. */
export const SIDE_LIMITS = { min: 200, max: 460 } as const;
export const RIGHT_LIMITS = { min: 260, max: 560 } as const;

function clampWidth(v: unknown, lim: { min: number; max: number }): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.round(Math.min(lim.max, Math.max(lim.min, v)));
}

function loadLayout(): ColumnWidths {
  try {
    const raw = window.localStorage?.getItem(LAYOUT_KEY);
    const data = raw ? (JSON.parse(raw) as Partial<ColumnWidths>) : {};
    return {
      side: clampWidth(data.side, SIDE_LIMITS),
      right: clampWidth(data.right, RIGHT_LIMITS),
    };
  } catch {
    return { side: null, right: null };
  }
}

function loadRightPanel(): RightPanelState {
  try {
    const raw = window.localStorage?.getItem(RIGHT_KEY);
    const data = raw ? (JSON.parse(raw) as Partial<RightPanelState>) : null;
    return {
      open: typeof data?.open === 'boolean' ? data.open : true,
      tab: data?.tab === 'chat' ? 'chat' : 'rede',
    };
  } catch {
    return { open: true, tab: 'rede' };
  }
}

function saveRightPanel(v: RightPanelState): void {
  try {
    window.localStorage?.setItem(RIGHT_KEY, JSON.stringify(v));
  } catch {
    // sem memória desta vez
  }
}

const mixerHolders = new Set<string>();

function loadVolumes(): Record<string, PersonVolume> {
  try {
    const raw = window.localStorage?.getItem(VOLUMES_KEY);
    const data = raw ? (JSON.parse(raw) as unknown) : null;
    if (!data || typeof data !== 'object') return {};
    const out: Record<string, PersonVolume> = {};
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      const o = v as Partial<PersonVolume>;
      const clamp = (n: unknown) => (typeof n === 'number' ? Math.max(0, Math.min(1, n)) : 1);
      out[k.slice(0, 40)] = { voice: clamp(o.voice), system: clamp(o.system) };
    }
    return out;
  } catch {
    return {};
  }
}

function saveVolumes(v: Record<string, PersonVolume>): void {
  try {
    window.localStorage?.setItem(VOLUMES_KEY, JSON.stringify(v));
  } catch {
    // sem memória desta vez
  }
}

interface AppState {
  /** 0.4.12: janela de Ajustes aberta nesta seção (null = fechada). */
  settingsOpen: SettingsSection | null;
  openSettings: (section?: SettingsSection) => void;
  closeSettings: () => void;
  appInfo: InfoState;
  settings: SettingsState;
  net: NetSnapshot;
  /** Aviso mostrado no topo (vindo do processo principal ou de uma ação que falhou). */
  notice: LocalNotice | null;
  loadAppInfo: () => Promise<void>;
  /** Carrega configurações e o retrato de rede, e passa a ouvir mudanças. */
  init: () => () => void;
  saveName: (name: string) => Promise<boolean>;
  // ── 0.4.8: perfil ──
  /** "Editar perfil" = Ajustes na seção Perfil (0.4.12). */
  openProfile: (open: boolean) => void;
  /** 0.4.10: botão "Atualizar" (null = ainda não leu). */
  update: UpdateState | null;
  startUpdate: () => void;
  checkUpdates: () => void;
  updateNotesSeen: () => void;
  /** 0.4.9: janela flutuante da transmissão (null = fechada). */
  floatWin: Window | null;
  floatOpacity: number;
  /** Abre a tela desta pessoa na janela flutuante (uma por enquanto). */
  openFloat: (sharerId: string) => void;
  /** Fecha a janelinha e a transmissão volta para a mesa (sem parar de assistir). */
  closeFloat: () => void;
  /** 0.5.3: Telas separadas abertas (uma por transmissão) e as janelas delas. */
  separateIds: string[];
  separateWins: Record<string, Window>;
  openSeparate: (sharerId: string) => void;
  closeSeparate: (sharerId: string) => void;
  closeAllSeparate: () => void;
  /** 0.4.13: tela que está na janela flutuante (a carta fica em pé com o selo "assistindo"). */
  floatId: string | null;
  /**
   * 0.4.15: largura (px) que a pessoa deu para cada tela na mesa, arrastando a borda. Vale
   * enquanto a tela estiver aberta (inclusive depois da tela cheia/flutuante); parou de
   * assistir, esquece.
   */
  streamSizes: Record<string, number>;
  setStreamSize: (sharerId: string, width: number | null) => void;
  /** 0.4.13: tela em tela cheia agora (as outras pausam: imagem mínima e som mudo). */
  fullId: string | null;
  setFullscreen: (sharerId: string, on: boolean) => void;
  /** 0.4.13: "Tela cheia" pedida numa carta ainda em pé — abre assim que a tela chegar. */
  pendingFull: string | null;
  setPendingFull: (sharerId: string | null) => void;
  setFloatOpacity: (v: number) => void;
  /** Nova foto (bytes já reduzidos; GIF como está) + recorte. */
  saveAvatar: (bytes: Uint8Array, crop: AvatarCrop, keep?: boolean) => Promise<boolean>;
  saveCrop: (crop: AvatarCrop) => Promise<boolean>;
  clearAvatar: () => Promise<boolean>;
  dismissNotice: () => void;
  act: (fn: () => Promise<IpcResult<ActionResult>>) => Promise<boolean>;
  /** Estado do vídeo (o que eu transmito, quem me assiste, o que eu assisto). */
  rtc: RtcView;
  /** Qualidade que eu quero ao assistir (padrão: Automática = tamanho do meu monitor). */
  viewQuality: ViewQuality;
  viewFps: 30 | 60;
  setView: (q: ViewQuality, fps: 30 | 60) => void;
  /** 0.5.5: nome da janela que estou transmitindo e que foi minimizada (null = tudo certo). */
  shareMinimized: string | null;
  // ── Etapa 6: controle remoto ──
  /** Quem controla (eu): meus pedidos e controles, por pessoa que transmite. */
  controlOut: Record<string, ControlOut>;
  requestControl: (sharerId: string) => void;
  releaseControl: (sharerId: string) => void;
  sendControlInput: (sharerId: string, ev: ControlInput, lossy: boolean) => void;
  /** Quem transmite (eu): pedido esperando resposta. */
  controlAsk: ControlAsk | null;
  answerControl: (accept: boolean, mouse: boolean, keyboard: boolean) => Promise<void>;
  /** Quem transmite (eu): controle liberado agora (vem do processo principal). */
  controlHost: ControlState | null;
  /** Onde está o mouse de quem me controla (0–1), para a setinha com o nome. */
  controlCursor: { x: number; y: number } | null;
  /** "Retomar": acaba o controle da minha tela. */
  takeBackControl: () => void;
  /** Camada da borda (janela transparente por cima da minha tela). */
  controlOverlayWin: Window | null;
  /** Limite que eu ponho quando transmito (null = sem limite). */
  shareCap: ShareCap;
  setShareCap: (cap: ShareCap) => void;
  startShare: (sourceId: string, label: string) => Promise<boolean>;
  /** 0.4.13: troca a tela/janela sem derrubar quem está assistindo. */
  switchShare: (sourceId: string, label: string) => Promise<boolean>;
  stopShare: () => Promise<void>;
  /** Assiste (até 4 telas; a quinta mostra um aviso). */
  watch: (sharerId: string) => void;
  /** Para de assistir uma tela (sem id: todas). */
  unwatch: (sharerId?: string) => void;
  // ── Etapa 5: som ──
  voice: VoiceView;
  appAudio: AudioAppsState;
  volumes: Record<string, PersonVolume>;
  /** Botão do microfone: liga ↔ mudo (se estava ensurdecido, volta tudo). */
  toggleMute: () => void;
  /** Botão de ensurdecer: não ouve nem fala. */
  toggleDeaf: () => void;
  setAudioSettings: (patch: AudioSettingsPatch) => Promise<void>;
  setAppAudioEnabled: (enabled: boolean) => Promise<void>;
  setAppAudio: (exe: string, send: boolean) => Promise<void>;
  setVolume: (name: string, kind: keyof PersonVolume, value: number) => void;
  // ── 0.4.6: painel da direita e mesa de som ──
  rightPanel: RightPanelState;
  /** 0.4.7: larguras arrastadas das colunas. */
  columns: ColumnWidths;
  setColumn: (which: keyof ColumnWidths, width: number | null) => void;
  setRightPanel: (patch: Partial<RightPanelState>) => void;
  /**
   * Quem está mostrando a mesa de som agora (aba Som, janela de transmitir). Enquanto houver
   * alguém, a lista de programas fica atualizada mesmo sem transmitir.
   */
  holdMixer: (who: string, on: boolean) => void;
  /** Medidor do microfone nas Configurações. */
  setMicTesting: (on: boolean) => void;
  /** Avisos pequenos "Fulano entrou" (somem sozinhos). */
  joinToasts: { key: string; name: string }[];
  // ── 0.5.0: Minhas fotos, nome da sala e chat ──
  choosePhoto: (hash: string) => Promise<boolean>;
  forgetPhoto: (hash: string) => Promise<boolean>;
  saveRoomName: (name: string | null) => Promise<boolean>;
  chat: ChatState;
  /** Manda texto e/ou arquivos (os arquivos sobem em pedaços antes da mensagem). */
  chatSend: (text: string, files: File[], mentions: string[]) => void;
  chatRetry: (cid: string) => void;
  chatDiscard: (cid: string) => void;
  chatEdit: (id: string, text: string, mentions: string[]) => void;
  chatDelete: (id: string) => void;
  chatReact: (id: string, emoji: string, on: boolean) => void;
  /** Estou digitando (avisa a sala no máximo a cada 3 s). */
  chatTyping: () => void;
  setChatReply: (m: ChatMessage | null) => void;
  /** Olhei o chat: zera as não lidas. */
  chatSeen: () => void;
  /** Aviso pequeno no canto (ex.: "Salvo em Downloads"). */
  toast: { key: string; text: string } | null;
  showToast: (text: string) => void;
  /** Aviso de erro no topo (para os componentes). */
  notify: (kind: LocalNotice['kind'], text: string) => void;
  /** 0.5.4: Ajustes › Visual › Animações (guardado neste PC). */
  animations: boolean;
  setAnimations: (on: boolean) => void;
}

const VISUAL_KEY = 'tf.visual';
function loadAnimations(): boolean {
  try {
    const raw = window.localStorage?.getItem(VISUAL_KEY);
    const v = raw ? (JSON.parse(raw) as { animations?: unknown }).animations : undefined;
    return v !== false;
  } catch {
    return true;
  }
}
/** Liga/desliga as animações no app inteiro (cartas, janelas, avisos, chat). */
function applyAnimations(on: boolean): void {
  setMotionEnabled(on);
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('no-motion', !on);
}

/** Etapa 6 (quem controla): um pedido/controle meu. */
export interface ControlOut {
  state: 'requesting' | 'active';
  at: number;
  paused: boolean;
  mouse: boolean;
  keyboard: boolean;
}
/** Etapa 6 (quem transmite): pedido de controle esperando resposta. */
export interface ControlAsk {
  from: string;
  name: string;
  at: number;
  mouse: boolean;
  keyboard: boolean;
}
/** Já mostrou o aviso de jogos com anti-cheat (aparece no primeiro pedido). */
export const CONTROL_WARNED_KEY = 'tf.controleAviso';

let rtc: RtcManager | null = null;
/** Etapa 6: o que transmito agora é a tela inteira (só assim dá para controlar). */
let shareIsScreen = false;
/** Quem transmite: quando recusei cada pessoa (o mesmo pedido só volta depois de 10 s). */
const ctlRefused = new Map<string, number>();
/** Quem controla: até quando não posso pedir de novo a cada pessoa. */
const ctlCooldown = new Map<string, number>();
let ctlQueue: ControlInput[] = [];
let ctlQueueFrom: string | null = null;
let ctlFlushTimer: ReturnType<typeof setTimeout> | null = null;
/** Quem controla: número de sequência dos movimentos, um por pessoa (nunca volta para trás). */
const ctlMoveSeq = new Map<string, number>();
let voice: VoiceManager | null = null;
let micTestCount = 0;
const systemAudio = new SystemAudioTrack();
/** Estado do microfone antes de ensurdecer (para voltar a ele). */
let micBeforeDeaf: MicState = 'on';

let seenNoticeId = 0;
let localSeq = 0;
let lastTypingSent = 0;
let typingTimer: ReturnType<typeof setTimeout> | null = null;

/** O chat está na frente dos olhos da pessoa agora? */
function chatVisible(): boolean {
  const st = useAppStore.getState();
  const focused = typeof document === 'undefined' || (!document.hidden && document.hasFocus());
  return st.rightPanel.open && st.rightPanel.tab === 'chat' && st.net.room !== null && focused;
}

/**
 * Qualidade de cada tela (0.4.13). "Automática" segue o tamanho em que a tela aparece:
 * carta na mesa até 720p (480p com 3 ou mais telas), tela cheia e janela flutuante no máximo.
 * Na tela cheia de outra pessoa, as demais pausam (imagem mínima; o som fica mudo).
 */
/** Roda depois que o próximo quadro foi desenhado (as animações já começaram na placa de vídeo). */
function afterFirstFrame(fn: () => void): void {
  if (typeof requestAnimationFrame !== 'function') {
    setTimeout(fn, 0);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(fn, 0)));
}

function prefsFor(sharerId: string): ViewPrefs {
  const st = useAppStore.getState();
  const fps = st.viewFps;
  // Tela cheia de outra pessoa: esta fica pausada (imagem mínima).
  if (st.fullId && st.fullId !== sharerId) return { maxHeight: 144, fps: 30 };
  if (st.viewQuality !== 'auto') return { maxHeight: st.viewQuality, fps };
  // 0.4.15 (D-179): "Automática" pede sempre o máximo (1080p), mesmo com a tela pequena na mesa
  // — imagem de tela precisa de nitidez (e o zoom da tela cheia aproveita).
  return { maxHeight: MAX_HEIGHT, fps };
}

function applyWatchPrefs(): void {
  if (!rtc) return;
  for (const w of rtc.view().watching) rtc.setWatchPrefs(w.sharerId, prefsFor(w.sharerId));
}

export const useAppStore = create<AppState>((set, get) => {
  const applySnapshot = (snap: NetSnapshot) => {
    const prev = get().net;
    set({ net: snap });
    const sounds = soundsForSnapshot(prev, snap);
    for (const s of sounds) playUiSound(s);
    // D-129: alguém bateu, começou a transmitir ou entrou → ícone pisca (se a janela estiver atrás).
    if (sounds.some((x) => x === 'porta' || x === 'transmitir' || (x === 'entrou' && prev.room))) {
      void window.tf.requestAttention().catch(() => {});
    }
    // "Fulano entrou" (D-127): só quem chegou enquanto eu já estava na sala.
    if (prev.room && snap.room) {
      const before = new Set(prev.room.members.map((m) => m.id));
      for (const m of snap.room.members) {
        if (m.isMe || before.has(m.id)) continue;
        localSeq += 1;
        const key = `j${localSeq}`;
        set({ joinToasts: [...get().joinToasts, { key, name: m.name }].slice(-3) });
        setTimeout(() => set({ joinToasts: get().joinToasts.filter((x) => x.key !== key) }), 4_000);
      }
    }
    // 0.5.0: entrou numa sala com o painel aberto → aba Chat; saiu → o chat some.
    if (!prev.room && snap.room && get().rightPanel.open && get().rightPanel.tab !== 'chat') {
      get().setRightPanel({ tab: 'chat' });
    }
    if (prev.room && !snap.room) set({ chat: EMPTY_CHAT });
    rtc?.updateRoom(snap.room?.members ?? null, snap.network.ip);
    voice?.updateRoom(snap.room?.members ?? null);
    if (snap.notice && snap.notice.id > seenNoticeId) {
      seenNoticeId = snap.notice.id;
      if (snap.notice.kind === 'error') playUiSound('erro');
      set({
        notice: { key: `m${snap.notice.id}`, kind: snap.notice.kind, text: snap.notice.text },
      });
    }
  };
  const localNotice = (kind: LocalNotice['kind'], text: string) => {
    localSeq += 1;
    if (kind === 'error') playUiSound('erro');
    set({ notice: { key: `l${localSeq}`, kind, text } });
  };

  // ── Etapa 6: controle remoto ───────────────────────────────────────────────
  const memberName = (id: string) => get().net.room?.members.find((m) => m.id === id)?.name ?? '?';
  const sendSig = (to: string, data: SignalData) => {
    void window.tf.sendSignal(to, data).catch(() => {});
  };
  /** Avisa a sala: transmito a tela inteira? quem controla? */
  const pushShareState = () => {
    const share = rtc?.view().share;
    if (!share) return;
    const host = get().controlHost;
    void window.tf
      .setShareState(true, share.label, {
        screen: shareIsScreen,
        controller: host?.active ? host.controllerId : null,
      })
      .catch(() => {});
  };
  const syncLocalControl = () => {
    const any = Object.values(get().controlOut).some((c) => c.state === 'active');
    void window.tf.controlLocal(any).catch(() => {});
  };
  const patchOut = (id: string, c: ControlOut | null) => {
    const rest = Object.fromEntries(Object.entries(get().controlOut).filter(([k]) => k !== id));
    set({ controlOut: c ? { ...rest, [id]: c } : rest });
  };
  const dropOut = (id: string, toast?: string) => {
    if (!get().controlOut[id]) return;
    patchOut(id, null);
    syncLocalControl();
    if (toast) get().showToast(toast);
  };
  const flushControl = () => {
    ctlFlushTimer = null;
    const from = ctlQueueFrom;
    if (!from || ctlQueue.length === 0) return;
    const batch = ctlQueue.slice(0, CONTROL_MAX_BATCH);
    ctlQueue = ctlQueue.slice(CONTROL_MAX_BATCH);
    void window.tf.controlInput(from, batch).catch(() => {});
    if (ctlQueue.length > 0) ctlFlushTimer = setTimeout(flushControl, 0);
  };
  const queueControl = (from: string, ev: ControlInput) => {
    if (ctlQueueFrom !== from) {
      ctlQueue = [];
      ctlQueueFrom = from;
    }
    ctlQueue.push(ev);
    if (ctlQueue.length >= CONTROL_MAX_BATCH) flushControl();
    else if (!ctlFlushTimer) ctlFlushTimer = setTimeout(flushControl, 8);
  };
  /** Algo chegou pelo canal de controle (quem me controla manda entrada; quem eu controlo, avisos). */
  const onControlMessage = (peerId: string, msg: unknown) => {
    const host = get().controlHost;
    if (host?.active && host.controllerId === peerId) {
      const p = controlInputSchema.safeParse(msg);
      if (p.success) queueControl(peerId, p.data);
      return;
    }
    const out = get().controlOut[peerId];
    if (out?.state === 'active') {
      const st = controlStatusSchema.safeParse(msg);
      if (st.success && st.data.paused !== out.paused) {
        patchOut(peerId, { ...out, paused: st.data.paused });
      }
    }
  };
  const endText = (reason: ControlEndReason, name: string): string => {
    if (reason === 'owner' || reason === 'emergency') return t.controle.retomou(name);
    if (reason === 'share-ended') return t.controle.mudou;
    return t.controle.encerrado;
  };
  const onControlSignal = (from: string, data: SignalData) => {
    const name = memberName(from);
    switch (data.kind) {
      case 'ctl-request': {
        const view = rtc?.view();
        const no = (extra: { busy?: boolean; notScreen?: boolean } = {}) =>
          sendSig(from, {
            kind: 'ctl-answer',
            accept: false,
            mouse: false,
            keyboard: false,
            ...extra,
          });
        if (!view?.share || !shareIsScreen) return no({ notScreen: true });
        if (!view.viewers.includes(from)) return no();
        const host = get().controlHost;
        const ask = get().controlAsk;
        if (host?.active && host.controllerId === from) return;
        if (host?.active || (ask && ask.from !== from)) return no({ busy: true });
        const refused = ctlRefused.get(from);
        if (refused && Date.now() - refused < CONTROL_RETRY_COOLDOWN_MS) return no();
        const at = Date.now();
        set({ controlAsk: { from, name, at, mouse: data.mouse, keyboard: data.keyboard } });
        playUiSound('porta');
        void window.tf.requestAttention().catch(() => {});
        setTimeout(() => {
          if (get().controlAsk?.at === at) void get().answerControl(false, false, false);
        }, CONTROL_REQUEST_TIMEOUT_MS);
        return;
      }
      case 'ctl-answer': {
        const out = get().controlOut[from];
        if (out?.state !== 'requesting') return;
        if (data.accept) {
          patchOut(from, {
            state: 'active',
            at: Date.now(),
            paused: false,
            mouse: data.mouse,
            keyboard: data.keyboard,
          });
          syncLocalControl();
          get().showToast(t.controle.aceito(name));
        } else {
          ctlCooldown.set(from, Date.now() + CONTROL_RETRY_COOLDOWN_MS);
          dropOut(
            from,
            data.busy
              ? t.controle.ocupado
              : data.notScreen
                ? t.controle.soTela
                : t.controle.recusado(name),
          );
        }
        return;
      }
      case 'ctl-end': {
        // "Soltar" vem de quem controla a MINHA tela; o resto vem de quem eu controlo
        // (importa quando dois controlam um ao outro).
        if (data.reason === 'controller') {
          const host = get().controlHost;
          if (host?.active && host.controllerId === from) void window.tf.controlEnd('controller');
          if (get().controlAsk?.from === from) {
            // Desistiu do pedido: conta como recusa (sem pedido/desistência em sequência).
            ctlRefused.set(from, Date.now());
            set({ controlAsk: null });
          }
          return;
        }
        if (get().controlOut[from]) dropOut(from, endText(data.reason, name));
        return;
      }
      default:
        return;
    }
  };
  /** Processo principal mudou o estado do controle da minha tela. */
  const onControlState = (s: ControlState) => {
    const prev = get().controlHost;
    if (s.active && s.controllerId) {
      set({ controlHost: s });
      if (!prev?.active || prev.controllerId !== s.controllerId) {
        pushShareState();
        openOverlay();
      } else if (prev.paused !== s.paused) {
        rtc?.sendControl(s.controllerId, { t: 'st', paused: s.paused });
      }
      return;
    }
    set({ controlHost: null, controlCursor: null });
    closeOverlay();
    ctlQueue = [];
    if (prev?.active && prev.controllerId) {
      if (s.reason !== 'controller') {
        sendSig(prev.controllerId, { kind: 'ctl-end', reason: s.reason ?? 'owner' });
      }
      pushShareState();
      if (s.reason === 'emergency') get().showToast(t.controle.cortado);
      else if (s.reason === 'controller') get().showToast(t.controle.soltou(prev.name));
    }
  };
  const openOverlay = () => {
    const have = get().controlOverlayWin;
    if (have && !have.closed) return;
    const w = openControlOverlayWindow(() => {
      if (get().controlOverlayWin === w) set({ controlOverlayWin: null });
    });
    set({ controlOverlayWin: w });
  };
  const closeOverlay = () => {
    const w = get().controlOverlayWin;
    set({ controlOverlayWin: null });
    closeFloatWindow(w);
  };
  const applyAudioSettings = (data: Settings) => {
    configureUiSounds(data.audio.uiSounds, data.audio.uiVolume);
    voice?.setSensitivity(data.audio.micSensitivity);
    void voice?.setMicOptions({
      deviceId: data.audio.micDeviceId,
      noiseReduction: data.audio.noiseReduction,
    });
  };
  const setMic = (mic: MicState) => {
    voice?.setMicState(mic);
    void window.tf.setMic(mic).catch(() => {});
  };
  const newId = () => {
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  };
  const myId = () => get().net.room?.members.find((m) => m.isMe)?.id ?? null;
  const patchChat = (patch: Partial<ChatState>) => {
    const chat = { ...get().chat, ...patch };
    if (chat.messages.length > CHAT_HISTORY_MAX)
      chat.messages = chat.messages.slice(-CHAT_HISTORY_MAX);
    set({ chat });
  };
  const onChatEvent = (e: ChatEvent) => {
    const chat = get().chat;
    switch (e.kind) {
      case 'reset':
        patchChat({ messages: e.messages, unread: 0, mentioned: false, typing: {} });
        return;
      case 'more':
        patchChat({ messages: [...chat.messages, ...e.messages] });
        return;
      case 'upsert': {
        const i = chat.messages.findIndex((m) => m.id === e.message.id);
        const messages =
          i >= 0
            ? chat.messages.map((m, k) => (k === i ? e.message : m))
            : [...chat.messages, e.message];
        const pending = e.cid ? chat.pending.filter((p) => p.cid !== e.cid) : chat.pending;
        const typing = Object.fromEntries(
          Object.entries(chat.typing).filter(([id]) => id !== e.message.from),
        );
        const replyTo =
          chat.replyTo?.id === e.message.id && e.message.deleted ? null : chat.replyTo;
        let { unread, mentioned } = chat;
        const me = myId();
        if (i < 0 && e.message.from !== me) {
          const forMe = me !== null && e.message.mentions.includes(me);
          if (!chatVisible()) {
            unread += 1;
            mentioned = mentioned || forMe;
            playUiSound(forMe ? 'marcado' : 'mensagem');
            if (forMe) void window.tf.requestAttention().catch(() => {});
          } else {
            // 0.5.2: com o chat aberto e o app na frente também toca (sem contar como não lida).
            playUiSound(forMe ? 'marcado' : 'mensagem');
          }
        }
        patchChat({ messages, pending, typing, unread, mentioned, replyTo });
        return;
      }
      case 'typing': {
        patchChat({ typing: { ...chat.typing, [e.from]: Date.now() + 5_000 } });
        if (typingTimer) clearTimeout(typingTimer);
        typingTimer = setTimeout(() => {
          const now = Date.now();
          const left = Object.fromEntries(
            Object.entries(get().chat.typing).filter(([, until]) => until > now),
          );
          patchChat({ typing: left });
        }, 5_100);
        return;
      }
      case 'error':
        if (e.cid) {
          patchChat({
            pending: chat.pending.map((p) =>
              p.cid === e.cid ? { ...p, status: 'failed', error: e.message } : p,
            ),
          });
        } else localNotice('error', e.message);
        return;
    }
  };
  /** Sobe um arquivo em pedaços; devolve o id que a sala deu (ou lança erro com a mensagem). */
  const uploadFile = async (file: File, onBytes: (n: number) => void): Promise<string> => {
    const begin = await window.tf.chatUploadBegin(file.name || 'arquivo', file.size);
    if (!begin.ok) throw new Error(t.erro.acao);
    if (!begin.data.ok || !begin.data.id) throw new Error(begin.data.message ?? t.erro.acao);
    const id = begin.data.id;
    try {
      for (let off = 0; off < file.size; off += UPLOAD_CHUNK) {
        const part = new Uint8Array(await file.slice(off, off + UPLOAD_CHUNK).arrayBuffer());
        const r = await window.tf.chatUploadChunk(id, part);
        if (!r.ok || !r.data.ok) throw new Error((r.ok && r.data.message) || t.erro.acao);
        onBytes(part.byteLength);
      }
    } catch (err) {
      void window.tf.chatUploadCancel(id).catch(() => {});
      throw err;
    }
    const end = await window.tf.chatUploadEnd(id);
    if (!end.ok) throw new Error(t.erro.acao);
    if (!end.data.ok || !end.data.file) throw new Error(end.data.message ?? t.erro.acao);
    return end.data.file.id;
  };
  const deliver = async (cid: string) => {
    const p = get().chat.pending.find((x) => x.cid === cid);
    if (!p) return;
    const setP = (patch: Partial<PendingChat>) =>
      patchChat({
        pending: get().chat.pending.map((x) => (x.cid === cid ? { ...x, ...patch } : x)),
      });
    setP({ status: 'sending', error: null, progress: 0 });
    try {
      const total = p.files.reduce((n, f) => n + f.size, 0) || 1;
      let sent = 0;
      const ids: string[] = [];
      for (const f of p.files) {
        ids.push(
          await uploadFile(f, (n) => {
            sent += n;
            setP({ progress: Math.min(1, sent / total) });
          }),
        );
      }
      const r = await window.tf.chatSend({
        cid,
        text: p.text,
        files: ids,
        mentions: p.mentions,
        ...(p.reply ? { replyTo: p.reply.id } : {}),
      });
      if (!r.ok) throw new Error(t.erro.acao);
      if (!r.data.ok) throw new Error(r.data.message ?? t.erro.acao);
    } catch (err) {
      setP({ status: 'failed', error: err instanceof Error ? err.message : t.chat.falhou });
    }
  };
  const logToFile = (msg: string, extra?: unknown) => {
    void window.tf
      .logInfo(msg, extra === undefined ? undefined : JSON.stringify(extra).slice(0, 4_000))
      .catch(() => {});
  };

  return {
    settingsOpen: null,
    openSettings: (section = 'perfil') => set({ settingsOpen: section }),
    closeSettings: () => set({ settingsOpen: null }),
    appInfo: { status: 'idle' },
    settings: { status: 'loading' },
    net: EMPTY_SNAPSHOT,
    notice: null,
    loadAppInfo: async () => {
      if (get().appInfo.status === 'loading' || get().appInfo.status === 'ready') return;
      set({ appInfo: { status: 'loading' } });
      try {
        const res = await window.tf.getAppInfo();
        set({ appInfo: res.ok ? { status: 'ready', info: res.data } : { status: 'error' } });
      } catch {
        set({ appInfo: { status: 'error' } });
      }
    },
    init: () => {
      rtc = new RtcManager({
        send: async (to, data) => {
          const r = await window.tf.sendSignal(to, data);
          return r.ok && r.data.ok;
        },
        setShareState: async (sharing, label) => {
          const host = get().controlHost;
          const r = await window.tf.setShareState(sharing, label, {
            screen: sharing && shareIsScreen,
            controller: sharing && host?.active ? host.controllerId : null,
          });
          return r.ok && r.data.ok;
        },
        onControlMessage,
        // Captura no tamanho real da tela/janela (até 1080p) e até 60 quadros; cada espectador
        // recebe a sua versão reduzida conforme pediu.
        getDisplayMedia: () =>
          navigator.mediaDevices.getDisplayMedia({
            video: {
              width: { max: 1920 },
              height: { max: 1080 },
              frameRate: { ideal: 60, max: 60 },
            },
            audio: false,
          }),
        createPeerConnection: () => new RTCPeerConnection({ iceServers: [] }),
        // Som do computador só onde dá para separar por programa (Windows).
        getSystemAudioTrack: async () => {
          if (!get().appAudio.available) return null;
          systemAudio.reset();
          return systemAudio.track();
        },
        newId,
        onChange: () => {
          if (!rtc) return;
          const view = rtc.view();
          // Etapa 6: quem me controlava parou de assistir/caiu → acaba; parei de assistir quem
          // eu controlava → esqueço o controle.
          const host = get().controlHost;
          if (host?.active && host.controllerId && !view.viewers.includes(host.controllerId)) {
            void window.tf.controlEnd('disconnected');
          }
          const watchingIds = new Set(view.watching.map((w) => w.sharerId));
          for (const id of Object.keys(get().controlOut)) {
            if (!watchingIds.has(id)) dropOut(id);
          }
          const ask = get().controlAsk;
          if (ask && !view.viewers.includes(ask.from)) set({ controlAsk: null });
          // Parou de assistir (eu ou quem transmitia): esquece o tamanho daquela tela.
          const sizes = get().streamSizes;
          const open = new Set(view.watching.map((w) => w.sharerId));
          const stale = Object.keys(sizes).filter((id) => !open.has(id));
          // Parou de transmitir: some o aviso de janela minimizada.
          const minimized = view.share ? get().shareMinimized : null;
          if (stale.length > 0) {
            const next = Object.fromEntries(Object.entries(sizes).filter(([id]) => open.has(id)));
            set({ rtc: view, streamSizes: next, shareMinimized: minimized });
          } else set({ rtc: view, shareMinimized: minimized });
        },
        log: logToFile,
      });
      voice = new VoiceManager({
        send: async (to, data) => {
          const r = await window.tf.sendSignal(to, data);
          return r.ok && r.data.ok;
        },
        createPeerConnection: () => new RTCPeerConnection({ iceServers: [] }),
        newId,
        // Anti-eco sempre ligado; chiado/volume só se a pessoa pedir (D-112).
        getMic: ({ deviceId, noiseReduction }) =>
          navigator.mediaDevices.getUserMedia({
            audio: {
              ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
              echoCancellation: true,
              noiseSuppression: noiseReduction,
              autoGainControl: noiseReduction,
              channelCount: 1,
            },
            video: false,
          }),
        meter: createMeter,
        onChange: () => {
          if (voice) set({ voice: voice.view() });
        },
        log: logToFile,
      });
      rtc.setViewPrefs({
        maxHeight: get().viewQuality === 'auto' ? MAX_HEIGHT : (get().viewQuality as number),
        fps: get().viewFps,
      });
      const offSignal = window.tf.onSignal((from, data) => {
        if (data.kind.startsWith('voice-')) void voice?.onSignal(from, data);
        else if (data.kind.startsWith('ctl-')) onControlSignal(from, data);
        else void rtc?.onSignal(from, data);
      });
      const offApps = window.tf.onAppAudio((state) => set({ appAudio: state }));
      // 0.5.5: a janela que transmito foi minimizada → imagem parada para os outros.
      const offCtlState = window.tf.onControlState(onControlState);
      const offCtlCursor = window.tf.onControlCursor((p) => set({ controlCursor: p }));
      const offShareWin = window.tf.onShareWindow(({ minimized, name }) => {
        if (!get().rtc.share) return;
        set({ shareMinimized: minimized ? name : null });
        if (minimized) get().showToast(t.transmitir.minimizadaAviso(name));
      });
      // 0.5.0: chat. Um aviso empurrado é mais novo que a leitura inicial.
      let chatPushed = false;
      const offChat = window.tf.onChat((e) => {
        chatPushed = true;
        onChatEvent(e);
      });
      void window.tf
        .chatGet()
        .then((r) => {
          if (r.ok && !chatPushed) patchChat({ messages: r.data.messages });
        })
        .catch(() => {});
      const offPcm = window.tf.onPcm((chunk) => systemAudio.feed(chunk));
      void window.tf
        .getAppAudioState()
        .then((r) => {
          if (r.ok) set({ appAudio: r.data });
        })
        .catch(() => {});
      // Um retrato empurrado é sempre mais novo que a leitura inicial: se chegar antes, vale ele.
      let pushed = false;
      const offSnap = window.tf.onNetSnapshot((snap) => {
        pushed = true;
        applySnapshot(snap);
      });
      // Igual ao retrato da rede: um aviso empurrado é mais novo que a leitura inicial.
      let updatePushed = false;
      const offUpdate = window.tf.onUpdateState((state) => {
        updatePushed = true;
        set({ update: state });
      });
      void window.tf
        .getUpdateState()
        .then((r) => {
          if (r.ok && !updatePushed) set({ update: r.data });
        })
        .catch(() => {});
      const off = () => {
        offChat();
        offUpdate();
        offSignal();
        offSnap();
        offApps();
        offShareWin();
        offCtlState();
        offCtlCursor();
        offPcm();
        voice?.shutdown();
      };
      void window.tf
        .getSettings()
        .then((r) => {
          set({ settings: r.ok ? { status: 'ready', data: r.data } : { status: 'error' } });
          if (r.ok) applyAudioSettings(r.data);
        })
        .catch(() => set({ settings: { status: 'error' } }));
      void window.tf
        .getNetSnapshot()
        .then((r) => {
          if (r.ok && !pushed) applySnapshot(r.data);
        })
        .catch(() => {});
      return off;
    },
    saveName: async (name) => {
      try {
        const r = await window.tf.setDisplayName(name);
        if (!r.ok) {
          localNotice('error', t.nome.invalido);
          return false;
        }
        set({ settings: { status: 'ready', data: r.data } });
        return true;
      } catch {
        localNotice('error', t.erro.acao);
        return false;
      }
    },
    openProfile: (open) => set({ settingsOpen: open ? 'perfil' : null }),
    update: null,
    startUpdate: () => {
      void window.tf.startUpdate().then((r) => {
        if (r.ok) set({ update: r.data });
      });
    },
    checkUpdates: () => {
      void window.tf.checkUpdates().then((r) => {
        if (r.ok) set({ update: r.data });
      });
    },
    updateNotesSeen: () => {
      void window.tf.updateNotesSeen().then((r) => {
        if (r.ok) set({ update: r.data });
      });
    },
    floatWin: null,
    floatOpacity: loadFloatOpacity(),
    floatId: null,
    streamSizes: {},
    setStreamSize: (sharerId, width) => {
      const rest = Object.fromEntries(
        Object.entries(get().streamSizes).filter(([id]) => id !== sharerId),
      );
      set({ streamSizes: width === null ? rest : { ...rest, [sharerId]: Math.round(width) } });
    },
    fullId: null,
    pendingFull: null,
    setPendingFull: (sharerId) => set({ pendingFull: sharerId }),
    separateIds: [],
    separateWins: {},
    openSeparate: (sharerId) => {
      const st = get();
      if (st.floatId === sharerId) st.closeFloat();
      const have = st.separateWins[sharerId];
      if (have && !have.closed) {
        have.focus();
        return;
      }
      const name = st.net.room?.members.find((m) => m.id === sharerId)?.name ?? '?';
      const createWin = (): boolean => {
        const w = openSeparateWindow(sharerId, t.separada.titulo(name), () => {
          if (get().separateWins[sharerId] === w) {
            const rest = Object.fromEntries(
              Object.entries(get().separateWins).filter(([id]) => id !== sharerId),
            );
            set({
              separateWins: rest,
              separateIds: get().separateIds.filter((x) => x !== sharerId),
            });
            applyWatchPrefs();
          }
        });
        if (!w) {
          localNotice('error', t.separada.erro);
          return false;
        }
        set({ separateWins: { ...get().separateWins, [sharerId]: w } });
        return true;
      };
      // Igual à flutuante: a tela começa a voltar a ser carta e a janela abre depois do
      // primeiro quadro (abrir uma janela trava o app por um instante).
      set({ separateIds: [...get().separateIds.filter((x) => x !== sharerId), sharerId] });
      applyWatchPrefs();
      const giveUp = () => {
        set({ separateIds: get().separateIds.filter((x) => x !== sharerId) });
        applyWatchPrefs();
      };
      if (reducedMotion()) {
        if (!createWin()) giveUp();
        return;
      }
      afterFirstFrame(() => {
        if (!get().separateIds.includes(sharerId) || get().separateWins[sharerId]) return;
        if (!createWin()) giveUp();
      });
    },
    closeSeparate: (sharerId) => {
      const w = get().separateWins[sharerId];
      const rest = Object.fromEntries(
        Object.entries(get().separateWins).filter(([id]) => id !== sharerId),
      );
      set({ separateWins: rest, separateIds: get().separateIds.filter((x) => x !== sharerId) });
      if (w) closeFloatWindow(w);
      applyWatchPrefs();
    },
    closeAllSeparate: () => {
      const wins = Object.values(get().separateWins);
      if (wins.length === 0 && get().separateIds.length === 0) return;
      set({ separateWins: {}, separateIds: [] });
      for (const w of wins) closeFloatWindow(w);
      applyWatchPrefs();
    },
    openFloat: (sharerId) => {
      // 0.5.3: uma transmissão fica num lugar só.
      if (get().separateIds.includes(sharerId)) get().closeSeparate(sharerId);
      const createWin = (): boolean => {
        const w = openFloatWindow(() => {
          if (get().floatWin === w) {
            set({ floatWin: null, floatId: null });
            applyWatchPrefs();
          }
        });
        if (!w) {
          localNotice('error', t.flutuante.erro);
          return false;
        }
        set({ floatWin: w });
        void window.tf.floatSetOpacity(get().floatOpacity);
        return true;
      };
      if (get().floatWin || reducedMotion()) {
        if (!get().floatWin && !createWin()) return;
        set({ floatId: sharerId });
        applyWatchPrefs();
        return;
      }
      // 0.4.14: primeiro a tela começa a voltar a ser carta; a janelinha abre depois do primeiro
      // quadro (abrir uma janela trava o app por um instante e congelaria o começo do giro).
      set({ floatId: sharerId });
      applyWatchPrefs();
      afterFirstFrame(() => {
        if (get().floatId !== sharerId || get().floatWin) return;
        if (!createWin()) {
          set({ floatId: null });
          applyWatchPrefs();
        }
      });
    },
    closeFloat: () => {
      const w = get().floatWin;
      set({ floatWin: null, floatId: null });
      if (w) closeFloatWindow(w);
      applyWatchPrefs();
    },
    setFullscreen: (sharerId, on) => {
      const cur = get().fullId;
      if (on) set({ fullId: sharerId });
      else if (cur === sharerId) set({ fullId: null });
      applyWatchPrefs();
    },
    setFloatOpacity: (v) => {
      const value = Math.min(1, Math.max(0.4, v));
      set({ floatOpacity: value });
      saveFloatOpacity(value);
      if (get().floatWin) void window.tf.floatSetOpacity(value);
    },
    saveAvatar: async (bytes, crop, keep) => {
      try {
        const r = await window.tf.setAvatar(bytes, crop, keep);
        if (!r.ok) {
          localNotice('error', r.error || t.perfil.erroFoto);
          return false;
        }
        set({ settings: { status: 'ready', data: r.data } });
        return true;
      } catch {
        localNotice('error', t.perfil.erroFoto);
        return false;
      }
    },
    choosePhoto: async (hash) => {
      try {
        const r = await window.tf.choosePhoto(hash);
        if (!r.ok) {
          localNotice('error', t.perfil.erroFoto);
          return false;
        }
        set({ settings: { status: 'ready', data: r.data } });
        return true;
      } catch {
        localNotice('error', t.perfil.erroFoto);
        return false;
      }
    },
    forgetPhoto: async (hash) => {
      try {
        const r = await window.tf.forgetPhoto(hash);
        if (r.ok) set({ settings: { status: 'ready', data: r.data } });
        return r.ok;
      } catch {
        return false;
      }
    },
    saveRoomName: async (name) => {
      try {
        const r = await window.tf.setRoomName(name);
        if (r.ok) set({ settings: { status: 'ready', data: r.data } });
        else localNotice('error', t.erro.acao);
        return r.ok;
      } catch {
        localNotice('error', t.erro.acao);
        return false;
      }
    },
    chat: EMPTY_CHAT,
    chatSend: (text, files, mentions) => {
      if (!text.trim() && files.length === 0) return;
      const cid = newId();
      const p: PendingChat = {
        cid,
        text,
        files,
        mentions,
        reply: get().chat.replyTo,
        status: 'sending',
        progress: 0,
        error: null,
        at: Date.now(),
      };
      patchChat({ pending: [...get().chat.pending, p], replyTo: null });
      lastTypingSent = 0;
      void deliver(cid);
    },
    chatRetry: (cid) => void deliver(cid),
    chatDiscard: (cid) => patchChat({ pending: get().chat.pending.filter((p) => p.cid !== cid) }),
    chatEdit: (id, text, mentions) => {
      void window.tf
        .chatEdit(id, text, mentions)
        .then((r) => {
          if (!r.ok || !r.data.ok) localNotice('error', (r.ok && r.data.message) || t.erro.acao);
        })
        .catch(() => localNotice('error', t.erro.acao));
    },
    chatDelete: (id) => {
      void window.tf
        .chatDelete(id)
        .then((r) => {
          if (!r.ok || !r.data.ok) localNotice('error', (r.ok && r.data.message) || t.erro.acao);
        })
        .catch(() => localNotice('error', t.erro.acao));
    },
    chatReact: (id, emoji, on) => {
      void window.tf.chatReact(id, emoji, on).catch(() => {});
    },
    chatTyping: () => {
      const now = Date.now();
      if (now - lastTypingSent < 3_000) return;
      lastTypingSent = now;
      void window.tf.chatTyping().catch(() => {});
    },
    setChatReply: (m) => patchChat({ replyTo: m }),
    chatSeen: () => {
      const c = get().chat;
      if (c.unread !== 0 || c.mentioned) patchChat({ unread: 0, mentioned: false });
    },
    toast: null,
    showToast: (text) => {
      localSeq += 1;
      const key = `t${localSeq}`;
      set({ toast: { key, text } });
      setTimeout(() => {
        if (get().toast?.key === key) set({ toast: null });
      }, 4_000);
    },
    notify: (kind, text) => localNotice(kind, text),
    animations: (() => {
      const on = loadAnimations();
      applyAnimations(on);
      return on;
    })(),
    setAnimations: (on) => {
      applyAnimations(on);
      try {
        window.localStorage?.setItem(VISUAL_KEY, JSON.stringify({ animations: on }));
      } catch {
        // sem memória desta vez
      }
      set({ animations: on });
    },
    saveCrop: async (crop) => {
      try {
        const r = await window.tf.setAvatarCrop(crop);
        if (r.ok) set({ settings: { status: 'ready', data: r.data } });
        return r.ok;
      } catch {
        return false;
      }
    },
    clearAvatar: async () => {
      try {
        const r = await window.tf.clearAvatar();
        if (r.ok) set({ settings: { status: 'ready', data: r.data } });
        return r.ok;
      } catch {
        return false;
      }
    },
    dismissNotice: () => set({ notice: null }),
    rtc: EMPTY_RTC,
    viewQuality: 'auto',
    viewFps: 60,
    setView: (q, fps) => {
      set({ viewQuality: q, viewFps: fps });
      applyWatchPrefs();
    },
    shareMinimized: null,
    controlOut: {},
    requestControl: (sharerId) => {
      if (get().controlOut[sharerId]) return;
      const until = ctlCooldown.get(sharerId) ?? 0;
      if (Date.now() < until) {
        get().showToast(t.controle.espere);
        return;
      }
      const at = Date.now();
      patchOut(sharerId, { state: 'requesting', at, paused: false, mouse: true, keyboard: true });
      sendSig(sharerId, { kind: 'ctl-request', mouse: true, keyboard: true });
      setTimeout(() => {
        const c = get().controlOut[sharerId];
        if (c?.state === 'requesting' && c.at === at) dropOut(sharerId, t.controle.semResposta);
      }, CONTROL_REQUEST_TIMEOUT_MS + 2_000);
    },
    releaseControl: (sharerId) => {
      if (!get().controlOut[sharerId]) return;
      sendSig(sharerId, { kind: 'ctl-end', reason: 'controller' });
      dropOut(sharerId);
    },
    sendControlInput: (sharerId, ev, lossy) => {
      if (get().controlOut[sharerId]?.state !== 'active') return;
      let msg = ev;
      if (ev.t === 'm') {
        const s = (ctlMoveSeq.get(sharerId) ?? 0) + 1;
        ctlMoveSeq.set(sharerId, s);
        msg = { ...ev, s };
      }
      rtc?.sendControl(sharerId, msg, lossy);
    },
    controlAsk: null,
    answerControl: async (accept, mouse, keyboard) => {
      const ask = get().controlAsk;
      if (!ask) return;
      set({ controlAsk: null });
      const refuse = (notScreen = false) =>
        sendSig(ask.from, {
          kind: 'ctl-answer',
          accept: false,
          mouse: false,
          keyboard: false,
          ...(notScreen ? { notScreen: true } : {}),
        });
      if (!accept || (!mouse && !keyboard)) {
        ctlRefused.set(ask.from, Date.now());
        refuse();
        return;
      }
      try {
        const r = await window.tf.controlGrant({
          controllerId: ask.from,
          name: ask.name,
          mouse,
          keyboard,
        });
        if (r.ok && r.data.ok) {
          sendSig(ask.from, { kind: 'ctl-answer', accept: true, mouse, keyboard });
          try {
            window.localStorage.setItem(CONTROL_WARNED_KEY, '1');
          } catch {
            // sem armazenamento: o aviso aparece de novo, sem problema
          }
          return;
        }
        localNotice('error', (r.ok && r.data.message) || t.controle.erro);
      } catch {
        localNotice('error', t.controle.erro);
      }
      refuse(true);
    },
    controlHost: null,
    controlCursor: null,
    takeBackControl: () => {
      void window.tf.controlEnd('owner').catch(() => {});
    },
    controlOverlayWin: null,
    shareCap: null,
    setShareCap: (cap) => {
      set({ shareCap: cap });
      rtc?.setShareCap(cap);
    },
    startShare: async (sourceId, label) => {
      if (!rtc) return false;
      try {
        const chosen = await window.tf.chooseShareSource(sourceId);
        if (!chosen.ok || !chosen.data.ok) {
          localNotice('error', (chosen.ok && chosen.data.message) || t.transmitir.erroFonte);
          return false;
        }
        shareIsScreen = sourceId.startsWith('screen:');
        await rtc.startShare(label, get().shareCap);
        return true;
      } catch {
        localNotice('error', t.transmitir.erroCaptura);
        return false;
      }
    },
    stopShare: async () => {
      await rtc?.stopShare();
    },
    watch: (sharerId) => {
      if (!rtc) return;
      const ok = rtc.watch(sharerId, 'auto', prefsFor(sharerId));
      if (!ok) localNotice('info', t.mesa.limite);
      applyWatchPrefs();
    },
    unwatch: (sharerId) => {
      const ids = sharerId ? [sharerId] : Object.keys(get().controlOut);
      for (const id of ids) if (get().controlOut[id]) get().releaseControl(id);
      rtc?.unwatch(sharerId);
      const st = get();
      if (st.floatId && (!sharerId || st.floatId === sharerId)) st.closeFloat();
      if (!sharerId) st.closeAllSeparate();
      else if (st.separateIds.includes(sharerId)) st.closeSeparate(sharerId);
      if (st.fullId && (!sharerId || st.fullId === sharerId)) set({ fullId: null });
      applyWatchPrefs();
    },
    switchShare: async (sourceId, label) => {
      if (!rtc) return false;
      try {
        const chosen = await window.tf.chooseShareSource(sourceId);
        if (!chosen.ok || !chosen.data.ok) {
          localNotice('error', (chosen.ok && chosen.data.message) || t.transmitir.erroFonte);
          return false;
        }
        shareIsScreen = sourceId.startsWith('screen:');
        await rtc.switchShare(label);
        return true;
      } catch {
        localNotice('error', t.transmitir.erroCaptura);
        return false;
      }
    },
    voice: EMPTY_VOICE,
    appAudio: EMPTY_APP_AUDIO,
    volumes: loadVolumes(),
    rightPanel: loadRightPanel(),
    columns: loadLayout(),
    setColumn: (which, width) => {
      const lim = which === 'side' ? SIDE_LIMITS : RIGHT_LIMITS;
      const next = { ...get().columns, [which]: width === null ? null : clampWidth(width, lim) };
      set({ columns: next });
      try {
        window.localStorage?.setItem(LAYOUT_KEY, JSON.stringify(next));
      } catch {
        // sem memória desta vez
      }
    },
    setRightPanel: (patch) => {
      const next = { ...get().rightPanel, ...patch };
      set({ rightPanel: next });
      saveRightPanel(next);
    },
    holdMixer: (who, on) => {
      const before = mixerHolders.size;
      if (on) mixerHolders.add(who);
      else mixerHolders.delete(who);
      const after = mixerHolders.size;
      if ((before === 0) === (after === 0)) return;
      void window.tf
        .setAppAudioPreview(after > 0)
        .then((r) => {
          if (r.ok) set({ appAudio: r.data });
        })
        .catch(() => {});
    },
    joinToasts: [],
    toggleMute: () => {
      const cur = get().voice.mic;
      setMic(cur === 'on' ? 'muted' : 'on');
    },
    toggleDeaf: () => {
      const cur = get().voice.mic;
      if (cur === 'deaf') setMic(micBeforeDeaf);
      else {
        micBeforeDeaf = cur;
        setMic('deaf');
      }
    },
    setAudioSettings: async (patch) => {
      try {
        const r = await window.tf.setAudioSettings(patch);
        if (!r.ok) {
          localNotice('error', t.erro.acao);
          return;
        }
        set({ settings: { status: 'ready', data: r.data } });
        applyAudioSettings(r.data);
      } catch {
        localNotice('error', t.erro.acao);
      }
    },
    setAppAudioEnabled: async (enabled) => {
      try {
        const r = await window.tf.setAppAudioEnabled(enabled);
        if (r.ok) set({ appAudio: r.data });
      } catch {
        localNotice('error', t.erro.acao);
      }
    },
    setAppAudio: async (exe, send) => {
      try {
        const r = await window.tf.setAppAudio(exe, send);
        if (r.ok) set({ appAudio: r.data });
      } catch {
        localNotice('error', t.erro.acao);
      }
    },
    setVolume: (name, kind, value) => {
      const cur = get().volumes[name] ?? { voice: 1, system: 1 };
      const next = {
        ...get().volumes,
        [name]: { ...cur, [kind]: Math.max(0, Math.min(1, value)) },
      };
      set({ volumes: next });
      saveVolumes(next);
    },
    setMicTesting: (on) => {
      // Contado (0.4.12): o teste do Início e a seção "Som e voz" podem pedir ao mesmo tempo.
      micTestCount = Math.max(0, micTestCount + (on ? 1 : -1));
      void voice?.setTesting(micTestCount > 0);
    },
    act: async (fn) => {
      try {
        const r = await fn();
        if (!r.ok) {
          localNotice('error', t.erro.acao);
          return false;
        }
        if (!r.data.ok) {
          localNotice('error', r.data.message ?? t.erro.acao);
          return false;
        }
        return true;
      } catch {
        localNotice('error', t.erro.acao);
        return false;
      }
    },
  };
});
