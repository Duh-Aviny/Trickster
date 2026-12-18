import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { LabChannel, LabEvent } from '../main/contract';

/** Ponte do Laboratório: só os canais da lista fechada + recebimento de eventos. */
const call = (channel: LabChannel, payload?: unknown) =>
  payload === undefined ? ipcRenderer.invoke(channel) : ipcRenderer.invoke(channel, payload);

const api = {
  call,
  onEvent: (cb: (e: LabEvent) => void) => {
    const listener = (_: IpcRendererEvent, e: LabEvent) => cb(e);
    ipcRenderer.on('lab:event', listener);
    return () => {
      ipcRenderer.removeListener('lab:event', listener);
    };
  },
};

contextBridge.exposeInMainWorld('lab', Object.freeze(api));
