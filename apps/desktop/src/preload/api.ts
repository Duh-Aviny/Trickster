import type {
  AvatarCrop,
  ActionResult,
  AppInfo,
  AudioAppsState,
  AudioSettingsPatch,
  ChatEvent,
  ChatFile,
  ChatMessage,
  ControlEndReason,
  ControlInput,
  ControlState,
  MicState,
  IpcResult,
  NetSnapshot,
  RendererError,
  Settings,
  ShareSource,
  SignalData,
  UpdateState,
} from '@tf/protocol';

/** Única API que a interface enxerga (window.tf). Nada de Node, nada de ipcRenderer cru. */
export interface TricksterApi {
  getAppInfo(): Promise<IpcResult<AppInfo>>;
  reportError(error: RendererError): Promise<IpcResult<undefined>>;
  logInfo(message: string, data?: string): Promise<IpcResult<undefined>>;
  getSettings(): Promise<IpcResult<Settings>>;
  setDisplayName(name: string): Promise<IpcResult<Settings>>;
  getNetSnapshot(): Promise<IpcResult<NetSnapshot>>;
  /** Recebe o retrato de rede/salas a cada mudança. Devolve a função para parar. */
  onNetSnapshot(listener: (snap: NetSnapshot) => void): () => void;
  createRoom(): Promise<IpcResult<ActionResult>>;
  renameRoom(name: string): Promise<IpcResult<ActionResult>>;
  leaveRoom(): Promise<IpcResult<ActionResult>>;
  knock(key: string): Promise<IpcResult<ActionResult>>;
  knockAddress(address: string): Promise<IpcResult<ActionResult>>;
  cancelKnock(): Promise<IpcResult<ActionResult>>;
  answerKnock(id: string, accept: boolean): Promise<IpcResult<ActionResult>>;
  listShareSources(): Promise<IpcResult<ShareSource[]>>;
  chooseShareSource(id: string): Promise<IpcResult<ActionResult>>;
  setShareState(
    sharing: boolean,
    label?: string,
    extra?: { screen?: boolean; controller?: string | null },
  ): Promise<IpcResult<ActionResult>>;
  /** Etapa 6 (quem transmite): libera/acaba o controle e repassa o que chegou. */
  controlGrant(g: {
    controllerId: string;
    name: string;
    mouse: boolean;
    keyboard: boolean;
  }): Promise<IpcResult<ActionResult>>;
  controlEnd(reason: ControlEndReason): Promise<IpcResult<ActionResult>>;
  controlInput(from: string, events: ControlInput[]): Promise<IpcResult<{ applied: number }>>;
  controlOverlay(p: {
    hover?: boolean;
    pill?: { x: number; y: number; w: number; h: number };
  }): Promise<IpcResult<ActionResult>>;
  /** Etapa 6 (quem controla): bloqueia o Alt+F4 local enquanto controla. */
  controlLocal(controlling: boolean): Promise<IpcResult<ActionResult>>;
  onControlState(listener: (s: ControlState) => void): () => void;
  onControlCursor(listener: (p: { x: number; y: number }) => void): () => void;
  sendSignal(to: string, data: SignalData): Promise<IpcResult<ActionResult>>;
  /** Recebe mensagens de vídeo de outras pessoas da sala. Devolve a função para parar. */
  onSignal(listener: (from: string, data: SignalData) => void): () => void;
  // ── Etapa 5: som ──
  setAudioSettings(patch: AudioSettingsPatch): Promise<IpcResult<Settings>>;
  setMic(mic: MicState): Promise<IpcResult<ActionResult>>;
  setAppAudioEnabled(enabled: boolean): Promise<IpcResult<AudioAppsState>>;
  setAppAudio(exe: string, send: boolean): Promise<IpcResult<AudioAppsState>>;
  getAppAudioState(): Promise<IpcResult<AudioAppsState>>;
  /** 0.4.8: foto de perfil. */
  setAvatar(bytes: Uint8Array, crop: AvatarCrop, keep?: boolean): Promise<IpcResult<Settings>>;
  /** 0.5.0: Minhas fotos e nome da minha sala. */
  choosePhoto(hash: string): Promise<IpcResult<Settings>>;
  forgetPhoto(hash: string): Promise<IpcResult<Settings>>;
  setRoomName(name: string | null): Promise<IpcResult<Settings>>;
  /** 0.5.0: chat da sala. */
  chatGet(): Promise<IpcResult<{ messages: ChatMessage[] }>>;
  chatSend(msg: {
    cid: string;
    text: string;
    files: string[];
    mentions: string[];
    replyTo?: string;
  }): Promise<IpcResult<ActionResult>>;
  chatEdit(id: string, text: string, mentions: string[]): Promise<IpcResult<ActionResult>>;
  chatDelete(id: string): Promise<IpcResult<ActionResult>>;
  chatReact(id: string, emoji: string, on: boolean): Promise<IpcResult<ActionResult>>;
  chatTyping(): Promise<IpcResult<undefined>>;
  chatUploadBegin(
    name: string,
    size: number,
  ): Promise<IpcResult<{ ok: boolean; id?: string; message?: string }>>;
  chatUploadChunk(id: string, bytes: Uint8Array): Promise<IpcResult<ActionResult>>;
  chatUploadEnd(id: string): Promise<IpcResult<{ ok: boolean; file?: ChatFile; message?: string }>>;
  chatUploadCancel(id: string): Promise<IpcResult<undefined>>;
  chatMedia(id: string): Promise<IpcResult<{ ok: boolean; src?: string; message?: string }>>;
  chatSave(id: string): Promise<IpcResult<ActionResult>>;
  openLink(url: string): Promise<IpcResult<ActionResult>>;
  onChat(listener: (e: ChatEvent) => void): () => void;
  /** 0.5.5: a janela que estou transmitindo foi minimizada ou voltou. */
  onShareWindow(listener: (e: { minimized: boolean; name: string }) => void): () => void;
  setAvatarCrop(crop: AvatarCrop): Promise<IpcResult<Settings>>;
  clearAvatar(): Promise<IpcResult<Settings>>;
  /** Mesa de som aberta: lista os programas (com volume e ícone) sem capturar. */
  setAppAudioPreview(on: boolean): Promise<IpcResult<AudioAppsState>>;
  /** Mudanças na lista "Som do computador". Devolve a função para parar. */
  onAppAudio(listener: (state: AudioAppsState) => void): () => void;
  /** Pedaços do som do computador capturado (20 ms). Devolve a função para parar. */
  onPcm(listener: (chunk: Uint8Array) => void): () => void;
  /** Fecha o programa e apaga tudo dele (só no programa instalado). */
  uninstall(): Promise<IpcResult<{ ok: boolean }>>;
  /** Dono tira alguém da sala. */
  removeMember(id: string): Promise<IpcResult<ActionResult>>;
  /** Pisca o ícone na barra de tarefas (só se a janela não estiver na frente). */
  requestAttention(): Promise<IpcResult<undefined>>;
  /** 0.4.10: botão "Atualizar" (só baixa quando a pessoa clica). */
  getUpdateState(): Promise<IpcResult<UpdateState>>;
  startUpdate(): Promise<IpcResult<UpdateState>>;
  checkUpdates(): Promise<IpcResult<UpdateState>>;
  updateNotesSeen(): Promise<IpcResult<UpdateState>>;
  onUpdateState(listener: (state: UpdateState) => void): () => void;
  /** 0.4.9: janela flutuante — arrastar, tamanho pelo cantinho, transparência e formato. */
  floatMoveBy(dx: number, dy: number): Promise<IpcResult<undefined>>;
  floatResizeBy(dx: number): Promise<IpcResult<undefined>>;
  floatSetOpacity(value: number): Promise<IpcResult<undefined>>;
  floatSetAspect(ratio: number): Promise<IpcResult<undefined>>;
}

declare global {
  interface Window {
    tf: TricksterApi;
  }
}
