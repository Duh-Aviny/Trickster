import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  AudioAppsState,
  ChatEvent,
  ControlState,
  IpcChannel,
  NetSnapshot,
  SignalData,
  UpdateState,
} from '@tf/protocol';
import type { TricksterApi } from './api';

/**
 * Ponte entre a interface e o processo principal.
 * Expõe só funções específicas; cada uma usa um canal da lista fechada.
 * A validação de verdade acontece no processo principal.
 */

const invoke = (channel: IpcChannel, payload?: unknown) =>
  payload === undefined ? ipcRenderer.invoke(channel) : ipcRenderer.invoke(channel, payload);

const api: TricksterApi = {
  getAppInfo: () => invoke('app:get-info'),
  reportError: (error) => invoke('log:renderer-error', error),
  logInfo: (message, data) =>
    invoke('log:renderer-info', data === undefined ? { message } : { message, data }),
  getSettings: () => invoke('settings:get'),
  setDisplayName: (name) => invoke('settings:set-name', { name }),
  getNetSnapshot: () => invoke('net:get-snapshot'),
  onNetSnapshot: (listener) => {
    // Repassa só o dado (nunca o objeto do evento, que daria acesso ao ipcRenderer).
    const handler = (_e: IpcRendererEvent, snap: NetSnapshot) => listener(snap);
    ipcRenderer.on('net:snapshot', handler);
    return () => {
      ipcRenderer.removeListener('net:snapshot', handler);
    };
  },
  createRoom: () => invoke('room:create'),
  renameRoom: (name) => invoke('room:rename', { name }),
  leaveRoom: () => invoke('room:leave'),
  knock: (key) => invoke('room:knock', { key }),
  knockAddress: (address) => invoke('room:knock-address', { address }),
  cancelKnock: () => invoke('room:cancel-knock'),
  answerKnock: (id, accept) => invoke('room:answer-knock', { id, accept }),
  listShareSources: () => invoke('share:list-sources'),
  chooseShareSource: (id) => invoke('share:choose', { id }),
  setShareState: (sharing, label, extra) =>
    invoke('share:set-state', {
      sharing,
      ...(label === undefined ? {} : { label }),
      ...(extra?.screen === undefined ? {} : { screen: extra.screen }),
      ...(extra?.controller === undefined ? {} : { controller: extra.controller }),
    }),
  controlGrant: (g) => invoke('control:grant', g),
  controlEnd: (reason) => invoke('control:end', { reason }),
  controlInput: (from, events) => invoke('control:input', { from, events }),
  controlOverlay: (p) => invoke('control:overlay', p),
  controlLocal: (controlling) => invoke('control:local', { controlling }),
  onControlState: (listener) => {
    const handler = (_e: IpcRendererEvent, s: ControlState) => listener(s);
    ipcRenderer.on('control:state', handler);
    return () => {
      ipcRenderer.removeListener('control:state', handler);
    };
  },
  onControlCursor: (listener) => {
    const handler = (_e: IpcRendererEvent, p: { x: number; y: number }) => listener(p);
    ipcRenderer.on('control:cursor', handler);
    return () => {
      ipcRenderer.removeListener('control:cursor', handler);
    };
  },
  sendSignal: (to, data) => invoke('rtc:send', { to, data }),
  onSignal: (listener) => {
    const handler = (_e: IpcRendererEvent, msg: { from: string; data: SignalData }) =>
      listener(msg.from, msg.data);
    ipcRenderer.on('rtc:signal', handler);
    return () => {
      ipcRenderer.removeListener('rtc:signal', handler);
    };
  },
  setAudioSettings: (patch) => invoke('settings:set-audio', patch),
  setMic: (mic) => invoke('room:set-mic', { mic }),
  setAppAudioEnabled: (enabled) => invoke('audio:set-enabled', { enabled }),
  setAppAudio: (exe, send) => invoke('audio:set-app', { exe, send }),
  getAppAudioState: () => invoke('audio:get-state'),
  setAvatar: (bytes, crop, keep) =>
    invoke('profile:set-avatar', keep === undefined ? { bytes, crop } : { bytes, crop, keep }),
  choosePhoto: (hash) => invoke('profile:use-photo', { hash }),
  forgetPhoto: (hash) => invoke('profile:forget-photo', { hash }),
  setRoomName: (name) => invoke('settings:set-room-name', { name }),
  chatGet: () => invoke('chat:get'),
  chatSend: (msg) => invoke('chat:send', msg),
  chatEdit: (id, text, mentions) => invoke('chat:edit', { id, text, mentions }),
  chatDelete: (id) => invoke('chat:delete', { id }),
  chatReact: (id, emoji, on) => invoke('chat:react', { id, emoji, on }),
  chatTyping: () => invoke('chat:typing'),
  chatUploadBegin: (name, size) => invoke('chat:upload-begin', { name, size }),
  chatUploadChunk: (id, bytes) => invoke('chat:upload-chunk', { id, bytes }),
  chatUploadEnd: (id) => invoke('chat:upload-end', { id }),
  chatUploadCancel: (id) => invoke('chat:upload-cancel', { id }),
  chatMedia: (id) => invoke('chat:media', { id }),
  chatSave: (id) => invoke('chat:save', { id }),
  openLink: (url) => invoke('app:open-link', { url }),
  onChat: (listener) => {
    const handler = (_e: IpcRendererEvent, ev: ChatEvent) => listener(ev);
    ipcRenderer.on('chat:event', handler);
    return () => {
      ipcRenderer.removeListener('chat:event', handler);
    };
  },
  onShareWindow: (listener) => {
    const handler = (_e: IpcRendererEvent, ev: { minimized: boolean; name: string }) =>
      listener(ev);
    ipcRenderer.on('share:window-state', handler);
    return () => {
      ipcRenderer.removeListener('share:window-state', handler);
    };
  },
  setAvatarCrop: (crop) => invoke('profile:set-crop', { crop }),
  clearAvatar: () => invoke('profile:clear-avatar'),
  setAppAudioPreview: (on) => invoke('audio:set-preview', { on }),
  onAppAudio: (listener) => {
    const handler = (_e: IpcRendererEvent, state: AudioAppsState) => listener(state);
    ipcRenderer.on('audio:apps', handler);
    return () => {
      ipcRenderer.removeListener('audio:apps', handler);
    };
  },
  uninstall: () => invoke('app:uninstall'),
  removeMember: (id) => invoke('room:remove-member', { id }),
  requestAttention: () => invoke('app:attention'),
  getUpdateState: () => invoke('update:get-state'),
  startUpdate: () => invoke('update:start'),
  checkUpdates: () => invoke('update:check', undefined),
  updateNotesSeen: () => invoke('update:notes-seen'),
  onUpdateState: (listener) => {
    const handler = (_e: IpcRendererEvent, state: UpdateState) => listener(state);
    ipcRenderer.on('update:state', handler);
    return () => {
      ipcRenderer.removeListener('update:state', handler);
    };
  },
  floatMoveBy: (dx, dy) => invoke('float:move-by', { dx, dy }),
  floatResizeBy: (dx) => invoke('float:resize-by', { dx }),
  floatSetOpacity: (value) => invoke('float:set-opacity', { value }),
  floatSetAspect: (ratio) => invoke('float:set-aspect', { ratio }),
  onPcm: (listener) => {
    const handler = (_e: IpcRendererEvent, chunk: Uint8Array) => listener(chunk);
    ipcRenderer.on('audio:pcm', handler);
    return () => {
      ipcRenderer.removeListener('audio:pcm', handler);
    };
  },
};

contextBridge.exposeInMainWorld('tf', Object.freeze(api));
