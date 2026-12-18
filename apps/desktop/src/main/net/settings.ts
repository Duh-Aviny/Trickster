import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  MY_PHOTOS_MAX,
  settingsSchema,
  type AudioSettingsPatch,
  type Settings,
  type StoredAvatar,
} from '@tf/protocol';

/** Quantos aplicativos a memória da lista de som guarda (os mais antigos saem). */
const MAX_REMEMBERED_APPS = 200;

/**
 * Configurações da pessoa (nome e ajustes de som), num arquivo settings.json dentro da
 * pasta de dados do perfil. Arquivo estragado ou ausente = começa do zero (pede o nome).
 * Arquivos de versões antigas (só com o nome) ganham os ajustes de som padrão.
 */
export class SettingsStore {
  private data: Settings = settingsSchema.parse({ displayName: null });

  constructor(private readonly file: string) {
    try {
      const parsed = settingsSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
      if (parsed.success) this.data = parsed.data;
    } catch {
      // primeira vez ou arquivo ilegível
    }
  }

  get(): Settings {
    return {
      ...this.data,
      audio: { ...this.data.audio, appAudio: { ...this.data.audio.appAudio } },
      myPhotos: this.data.myPhotos.map((p) => ({ ...p, crop: { ...p.crop } })),
    };
  }

  /** 0.5.0: nome das salas que eu abro (null = "Sala do <nome>"). */
  setRoomName(name: string | null): Settings {
    this.data = settingsSchema.parse({ ...this.data, roomName: name });
    this.save();
    return this.get();
  }

  /**
   * 0.5.0: guarda em "Minhas fotos" (a mais recente primeiro). Se já está lá, só atualiza o
   * recorte e sobe para o começo. Coleção cheia: devolve null (a interface avisa).
   */
  keepPhoto(photo: StoredAvatar): Settings | null {
    const rest = this.data.myPhotos.filter((p) => p.hash !== photo.hash);
    if (rest.length >= MY_PHOTOS_MAX) return null;
    this.data = settingsSchema.parse({ ...this.data, myPhotos: [photo, ...rest] });
    this.save();
    return this.get();
  }

  /** Atualiza o recorte guardado de uma foto da coleção (se estiver lá). */
  updatePhotoCrop(hash: string, crop: StoredAvatar['crop']): void {
    if (!this.data.myPhotos.some((p) => p.hash === hash)) return;
    this.data = settingsSchema.parse({
      ...this.data,
      myPhotos: this.data.myPhotos.map((p) => (p.hash === hash ? { ...p, crop } : p)),
    });
    this.save();
  }

  /** Tira uma foto da coleção (a foto atual não muda). */
  forgetPhoto(hash: string): Settings {
    this.data = settingsSchema.parse({
      ...this.data,
      myPhotos: this.data.myPhotos.filter((p) => p.hash !== hash),
    });
    this.save();
    return this.get();
  }

  setDisplayName(name: string): Settings {
    this.data = settingsSchema.parse({ ...this.data, displayName: name });
    this.save();
    return this.get();
  }

  /** Minha foto de perfil (0.4.8); null = sem foto. */
  setAvatar(avatar: StoredAvatar | null): Settings {
    this.data = settingsSchema.parse({ ...this.data, avatar });
    this.save();
    return this.get();
  }

  setAudio(patch: AudioSettingsPatch): Settings {
    this.data = settingsSchema.parse({ ...this.data, audio: { ...this.data.audio, ...patch } });
    this.save();
    return this.get();
  }

  /** Lembra se um aplicativo manda som ou não ("chrome.exe" → true/false). */
  setAppAudio(exe: string, send: boolean): Settings {
    // O mais recente vai para o fim; os mais antigos saem quando passa do limite.
    const entries = Object.entries(this.data.audio.appAudio).filter(([k]) => k !== exe);
    entries.push([exe, send]);
    const apps = Object.fromEntries(entries.slice(-MAX_REMEMBERED_APPS));
    this.data = settingsSchema.parse({
      ...this.data,
      audio: { ...this.data.audio, appAudio: apps },
    });
    this.save();
    return this.get();
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    renameSync(tmp, this.file); // troca de uma vez: nunca fica arquivo pela metade
  }
}
