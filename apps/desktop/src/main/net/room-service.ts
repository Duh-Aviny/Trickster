import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  DISCOVERY_MULTICAST_GROUP,
  DISCOVERY_PORT,
  MAX_ROOM_PARTICIPANTS,
  ROOM_NAME_MAX,
  ROOM_SERVER_PORT,
  type ActionResult,
  type DiscoveredRoom,
  type NetSnapshot,
  type Notice,
  type AvatarMeta,
  type AvatarView,
  type ChatAction,
  type ChatEvent,
  type ChatFile,
  type ChatMessage,
  CHAT_HISTORY_MAX,
  type Member,
  type MicState,
  type RoomMemberView,
  type ServerMessage,
  type SignalData,
  type StoredAvatar,
  PROFILE_PORT,
} from '@tf/protocol';
import { startRoomServer, type RoomServer } from '@tf/signaling';
import {
  ChatFileError,
  ChatHostFiles,
  ChatMediaCache,
  downloadChatFile,
  freeName,
  uploadChatFile,
} from '../chat/files';
import type { Logger } from '../logger';
import type { AvatarStore } from '../profile/avatars';
import { Discovery, type DiscoveryTarget, type FoundVersion } from './discovery';
import { ProfileServer } from './profile-server';
import { compareVersions } from '../update/signature';
import { parseAddress, type RadminInterface } from './radmin';
import { RoomClient, type RoomClientEvent } from './room-client';

/**
 * O "cérebro" das salas no processo principal. Junta:
 * - a busca de salas (Discovery),
 * - o servidor da minha sala, quando eu sou o dono (RoomServer),
 * - a conexão com a sala de outra pessoa, quando eu entro (RoomClient),
 * e entrega para a interface um retrato único (NetSnapshot) a cada mudança.
 */

export interface RoomServiceOptions {
  appVersion: string;
  log: Logger;
  /** Nome atual da pessoa (null = ainda não escolheu). */
  getDisplayName: () => string | null;
  /** Descobre a placa do Radmin (chamado de tempos em tempos). */
  findNetwork: () => RadminInterface | null;
  /** Portas da busca (testes/desenvolvimento podem trocar). */
  discoveryListenPort?: number;
  discoveryTargets?: (net: RadminInterface) => DiscoveryTarget[];
  roomServerPort?: number;
  networkCheckMs?: number;
  onSnapshot: (s: NetSnapshot) => void;
  /** Mensagem de vídeo recebida de alguém da sala. */
  onSignal?: (from: string, data: SignalData) => void;
  /** 0.4.8: fotos de perfil guardadas e a minha foto atual. */
  avatars?: AvatarStore;
  getAvatar?: () => StoredAvatar | null;
  /** Porta do balcão da foto (testes trocam; padrão PROFILE_PORT). */
  profilePort?: number;
  /** 0.5.0: nome das salas que eu abro (null = "Sala do <nome>"). */
  getRoomName?: () => string | null;
  /** 0.5.0: pasta dos arquivos do chat (temporários da minha sala e cópias das outras). */
  chatDir?: string;
  /** 0.5.0: novidades do chat para a interface. */
  onChat?: (e: ChatEvent) => void;
}

/** Endereço que a interface usa para mostrar uma imagem/vídeo do chat. */
export const chatMediaSrc = (id: string): string => `app://twisted-fate/chat/${id}`;

/** Endereço que a interface usa para mostrar uma foto já guardada. */
export const avatarSrc = (hash: string): string => `app://twisted-fate/avatar/${hash}`;

type Mode = NetSnapshot['mode'];

interface MemberRoom {
  name: string;
  host: string;
  port: number;
  members: (Member & { isMe: boolean })[];
}

export class RoomService {
  private net: RadminInterface | null = null;
  private discovery: Discovery | null = null;
  private profileServer: ProfileServer | null = null;
  private server: RoomServer | null = null;
  private roomId: string | null = null;
  private client: RoomClient | null = null;
  private mode: Mode = 'idle';
  private memberRoom: MemberRoom | null = null;
  private myMemberId: string | null = null;
  private knocking: NetSnapshot['knocking'] = null;
  private notice: Notice | null = null;
  private noticeSeq = 0;
  private netTimer: NodeJS.Timeout | null = null;
  private emitQueued = false;
  /** O que eu estou transmitindo (para avisar de novo depois de uma queda). */
  private myShare: { sharing: boolean; label?: string; screen?: boolean } = { sharing: false };
  /** Meu microfone (vale para qualquer sala; reenviado ao entrar ou voltar). */
  private myMic: MicState = 'on';
  /** Identificador do meu "estou aqui" nesta execução (aba Rede). */
  private readonly presenceId = randomBytes(8).toString('hex');
  /** 0.5.0: chat da sala onde estou (espelho do que o dono guarda). */
  private chatLog: ChatMessage[] = [];
  readonly hostFiles: ChatHostFiles | null;
  readonly mediaCache: ChatMediaCache | null;

  constructor(private readonly opts: RoomServiceOptions) {
    this.hostFiles = opts.chatDir ? new ChatHostFiles(join(opts.chatDir, 'sala'), opts.log) : null;
    this.mediaCache = opts.chatDir
      ? new ChatMediaCache(join(opts.chatDir, 'copias'), opts.log)
      : null;
    // O que sobrou de uma queda do programa é limpo agora.
    this.hostFiles?.reset();
    this.mediaCache?.clear();
  }

  async start(): Promise<void> {
    await this.refreshNetwork();
    this.netTimer = setInterval(
      () => void this.refreshNetwork(),
      this.opts.networkCheckMs ?? 5_000,
    );
    this.netTimer.unref();
  }

  async shutdown(): Promise<void> {
    if (this.netTimer) clearInterval(this.netTimer);
    this.netTimer = null;
    this.client?.leave();
    this.client = null;
    await this.closeOwnRoom();
    await this.discovery?.stop();
    this.discovery = null;
    await this.profileServer?.stop();
    this.profileServer = null;
  }

  // ── Ações pedidas pela interface ──────────────────────────────────────────

  /** Troquei (ou tirei) a foto de perfil: avisa a sala e o "estou aqui". */
  avatarChanged(): void {
    const meta = this.myAvatarMeta();
    this.server?.setOwnerAvatar(meta);
    this.client?.setAvatar(meta);
    this.emit();
  }

  /** Uma foto de amigo acabou de chegar: atualiza a interface. */
  avatarReady(): void {
    this.emit();
  }

  /** A pessoa trocou de nome: atualiza a aba Rede e o "estou aqui". */
  nameChanged(): void {
    this.emit();
  }

  async createRoom(): Promise<ActionResult> {
    const name = this.opts.getDisplayName();
    if (!name) return fail('Escolha seu nome antes de criar uma sala.');
    if (!this.net) return fail('O Radmin VPN não foi encontrado. Abra o Radmin e tente de novo.');
    if (this.mode !== 'idle') return fail('Saia da sala atual antes de criar outra.');

    const host = this.net.address;
    const roomName = (this.opts.getRoomName?.() ?? `Sala do ${name}`).slice(0, ROOM_NAME_MAX);
    this.hostFiles?.reset();
    this.resetChat();
    const base = {
      host,
      serverVersion: this.opts.appVersion,
      roomName,
      ownerName: name,
      ownerAvatar: this.myAvatarMeta(),
      ownerProfilePort: this.profileServer?.port ?? 0,
      logger: {
        info: (m: string) => this.opts.log.info(m),
        warn: (m: string, e?: unknown) => this.opts.log.warn(m, e),
        error: (m: string, e?: unknown) => this.opts.log.error(m, e),
      },
      onChange: () => this.onOwnRoomChange(),
      onOwnerSignal: (from: string, data: SignalData) => this.opts.onSignal?.(from, data),
      onOwnerChat: (msg: ServerMessage) => this.onChatMessage(msg),
      ...(this.hostFiles
        ? {
            chatFiles: {
              take: (id: string, up: string) => this.hostFiles?.take(id, up) ?? null,
              drop: (ids: string[]) => this.hostFiles?.drop(ids),
            },
          }
        : {}),
    };
    try {
      this.server = await startRoomServer({
        ...base,
        port: this.opts.roomServerPort ?? ROOM_SERVER_PORT,
      });
    } catch (err) {
      // Porta ocupada (ex.: duas cópias no mesmo PC): usa outra livre.
      this.opts.log.warn('Porta padrão da sala ocupada, usando outra', String(err));
      try {
        this.server = await startRoomServer({ ...base, port: 0 });
      } catch (err2) {
        this.opts.log.error('Não foi possível abrir a sala', err2);
        return fail('Não foi possível abrir a sala nesta rede.');
      }
    }
    this.server.setOwnerMic(this.myMic);
    this.roomId = randomBytes(8).toString('hex');
    this.mode = 'owner';
    this.opts.log.info('Sala criada', { name: roomName, host, port: this.server.port });
    this.announceOwnRoom();
    this.emit();
    return { ok: true };
  }

  renameRoom(name: string): ActionResult {
    if (this.mode !== 'owner' || !this.server) return fail('Só o dono pode renomear a sala.');
    this.server.rename(name);
    return { ok: true };
  }

  async leave(): Promise<ActionResult> {
    if (this.mode === 'owner') {
      await this.closeOwnRoom();
      this.setNotice('info', 'Você fechou a sala.');
    } else if (this.client) {
      const c = this.client;
      this.client = null;
      c.leave();
      this.resetMember();
    }
    this.mode = 'idle';
    this.emit();
    return { ok: true };
  }

  knock(key: string): ActionResult {
    const room = this.discoveredList().find((r) => r.key === key);
    if (!room || room.mine) return fail('Essa sala não está mais na lista.');
    return this.startKnock(room.host, room.port, {
      roomName: room.name,
      ownerName: room.ownerName,
    });
  }

  knockAddress(text: string): ActionResult {
    const addr = parseAddress(text, ROOM_SERVER_PORT);
    if (!addr)
      return fail('Endereço inválido. Use o formato 26.123.45.67 (ou 26.123.45.67:47800).');
    return this.startKnock(addr.host, addr.port, null);
  }

  cancelKnock(): ActionResult {
    if (this.mode !== 'knocking' || !this.client) return fail('Nenhum pedido em andamento.');
    const c = this.client;
    this.client = null;
    c.cancelKnock();
    this.resetMember();
    this.mode = 'idle';
    this.emit();
    return { ok: true };
  }

  /** Dono remove alguém (D-126). */
  removeMember(id: string): ActionResult {
    if (!this.server) return fail('Você não tem uma sala aberta.');
    if (!this.server.removeMember(id)) return fail('Essa pessoa não está mais na sala.');
    return { ok: true };
  }

  answerKnock(id: string, accept: boolean): ActionResult {
    if (!this.server) return fail('Você não tem uma sala aberta.');
    if (!this.server.answerKnock(id, accept)) return fail('Esse pedido não existe mais.');
    return { ok: true };
  }

  /** Comecei/parei de transmitir a tela. */
  setSharing(
    sharing: boolean,
    label?: string,
    extra: { screen?: boolean; controller?: string | null } = {},
  ): ActionResult {
    this.myShare = sharing
      ? { sharing, ...(label ? { label } : {}), ...(extra.screen ? { screen: true } : {}) }
      : { sharing: false };
    if (this.mode === 'owner' && this.server) {
      this.server.setOwnerSharing(sharing, label, extra);
      return { ok: true };
    }
    if ((this.mode === 'member' || this.mode === 'reconnecting') && this.client) {
      this.client.setShare(sharing, label, extra);
      return { ok: true };
    }
    if (!sharing) return { ok: true };
    return fail('Entre numa sala para transmitir a tela.');
  }

  /** Liguei/desliguei o microfone ou ensurdeci. */
  setMic(mic: MicState): ActionResult {
    this.myMic = mic;
    if (this.mode === 'owner' && this.server) this.server.setOwnerMic(mic);
    else if (this.mode === 'member' && this.client) this.client.setMic(mic);
    return { ok: true };
  }

  /** Mensagem de vídeo para outra pessoa da sala. */
  sendSignal(to: string, data: SignalData): ActionResult {
    if (this.mode === 'owner' && this.server) {
      return this.server.sendOwnerSignal(to, data)
        ? { ok: true }
        : fail('Essa pessoa não está mais na sala.');
    }
    if (this.mode === 'member' && this.client) {
      return this.client.sendSignal(to, data)
        ? { ok: true }
        : fail('Conexão com a sala indisponível.');
    }
    return fail('Você não está em uma sala.');
  }

  // ── 0.5.0: chat ───────────────────────────────────────────────────────────

  chatHistory(): ChatMessage[] {
    return this.chatLog;
  }

  chatAction(action: ChatAction): ActionResult {
    if (this.mode === 'owner' && this.server) {
      this.server.ownerChat(action);
      return { ok: true };
    }
    if (this.mode === 'member' && this.client?.sendChat(action)) return { ok: true };
    if (this.mode === 'reconnecting') return fail('Reconectando com a sala… tente de novo já já.');
    return fail('Você não está em uma sala.');
  }

  /** Manda um arquivo que já está inteiro no disco (temporário: é movido ou apagado). */
  async chatUpload(path: string, name: string): Promise<ChatFile> {
    if (this.mode === 'owner' && this.server && this.hostFiles) {
      return this.hostFiles.addFile(path, name, this.server.ownerId);
    }
    const target = this.ownerCounter();
    if (this.mode !== 'member' || !target) throw new ChatFileError('Você não está em uma sala.');
    return uploadChatFile({ ...target, path, name });
  }

  /** Caminho local de um arquivo do chat (no dono: a pasta da sala; nos outros: a cópia). */
  async chatMedia(id: string): Promise<string> {
    const meta = this.findFile(id);
    if (!meta) throw new ChatFileError('Esse arquivo não está mais na sala.');
    if (this.mode === 'owner') {
      const e = this.hostFiles?.get(id);
      if (!e) throw new ChatFileError('Esse arquivo não está mais na sala.');
      return e.path;
    }
    const target = this.ownerCounter();
    if (!target || !this.mediaCache) throw new ChatFileError('Você não está em uma sala.');
    return this.mediaCache.ensure(meta, target.host, target.port, target.token);
  }

  /** Arquivo local já pronto para mostrar (sem baixar nada). */
  chatLocalPath(id: string): { path: string; mime: string } | null {
    const meta = this.findFile(id);
    if (!meta) return null;
    const path =
      this.mode === 'owner' ? (this.hostFiles?.get(id)?.path ?? null) : this.mediaCache?.get(id);
    return path ? { path, mime: meta.mime || 'application/octet-stream' } : null;
  }

  /** "Salvar": copia (ou baixa) para a pasta indicada com um nome livre. Devolve o caminho. */
  async chatSave(id: string, dir: string): Promise<string> {
    const meta = this.findFile(id);
    if (!meta) throw new ChatFileError('Esse arquivo não está mais na sala.');
    mkdirSync(dir, { recursive: true });
    const dest = freeName(dir, meta.name);
    const local = this.chatLocalPath(id);
    if (local) {
      copyFileSync(local.path, dest);
      return dest;
    }
    const target = this.ownerCounter();
    if (!target) throw new ChatFileError('Você não está em uma sala.');
    await downloadChatFile({ ...target, id, size: meta.size, to: dest });
    return dest;
  }

  private findFile(id: string): ChatFile | null {
    for (let i = this.chatLog.length - 1; i >= 0; i--) {
      const f = this.chatLog[i]?.files.find((x) => x.id === id);
      if (f) return f;
    }
    return null;
  }

  /** Onde fica o balcão de arquivos do dono da sala em que entrei. */
  private ownerCounter(): { host: string; port: number; token: string } | null {
    const owner = this.memberRoom?.members.find((m) => m.isOwner);
    const token = this.client?.token;
    if (!owner || !token || !owner.profilePort) return null;
    return { host: owner.addr || this.memberRoom?.host || '', port: owner.profilePort, token };
  }

  private onChatMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'chat-history':
        if (msg.first) {
          this.chatLog = [...msg.messages];
          this.opts.onChat?.({ kind: 'reset', messages: this.chatLog });
        } else {
          this.chatLog.push(...msg.messages);
          this.trimChat();
          this.opts.onChat?.({ kind: 'more', messages: msg.messages });
        }
        return;
      case 'chat-upsert': {
        const i = this.chatLog.findIndex((m) => m.id === msg.message.id);
        if (i >= 0) this.chatLog[i] = msg.message;
        else {
          this.chatLog.push(msg.message);
          this.trimChat();
        }
        this.opts.onChat?.({
          kind: 'upsert',
          message: msg.message,
          ...(msg.cid ? { cid: msg.cid } : {}),
        });
        return;
      }
      case 'chat-typing':
        this.opts.onChat?.({ kind: 'typing', from: msg.from });
        return;
      case 'chat-error':
        this.opts.onChat?.({
          kind: 'error',
          message: msg.message,
          ...(msg.cid ? { cid: msg.cid } : {}),
        });
        return;
      default:
        return;
    }
  }

  private trimChat(): void {
    if (this.chatLog.length > CHAT_HISTORY_MAX) {
      this.chatLog.splice(0, this.chatLog.length - CHAT_HISTORY_MAX);
    }
  }

  /** Saiu da sala (ou a sala fechou): o chat some. */
  private resetChat(): void {
    const had = this.chatLog.length > 0;
    this.chatLog = [];
    this.mediaCache?.clear();
    if (had) this.opts.onChat?.({ kind: 'reset', messages: [] });
  }

  // ── Retrato para a interface ──────────────────────────────────────────────

  snapshot(): NetSnapshot {
    let room: NetSnapshot['room'] = null;
    let knocks: NetSnapshot['knocks'] = [];
    if (this.mode === 'owner' && this.server) {
      const s = this.server.snapshot();
      room = {
        name: s.name,
        isOwner: true,
        host: this.server.host,
        port: this.server.port,
        members: s.members.map((m) => this.toView(m, m.id === s.ownerId)),
      };
      knocks = s.knocks;
    } else if ((this.mode === 'member' || this.mode === 'reconnecting') && this.memberRoom) {
      room = {
        name: this.memberRoom.name,
        isOwner: false,
        host: this.memberRoom.host,
        port: this.memberRoom.port,
        members: this.memberRoom.members.map((m) => this.toView(m, m.isMe)),
      };
    }
    return {
      network: { ip: this.net?.address ?? null },
      discovered: this.discoveredList(),
      people: this.peopleList(room?.name ?? null),
      mode: this.mode,
      room,
      knocking: this.mode === 'knocking' ? this.knocking : null,
      knocks,
      notice: this.notice,
    };
  }

  // ── Interno ───────────────────────────────────────────────────────────────

  private startKnock(
    host: string,
    port: number,
    info: { roomName: string; ownerName: string } | null,
  ): ActionResult {
    const name = this.opts.getDisplayName();
    if (!name) return fail('Escolha seu nome antes de entrar numa sala.');
    if (this.mode !== 'idle') return fail('Saia da sala atual antes de entrar em outra.');
    if (this.net && host === this.net.address && this.server) return fail('Essa é a sua sala.');

    this.mode = 'knocking';
    this.knocking = info;
    this.memberRoom = { name: info?.roomName ?? 'Sala', host, port, members: [] };
    const client = new RoomClient({
      host,
      port,
      displayName: name,
      appVersion: this.opts.appVersion,
      log: this.opts.log,
      getProfile: () => ({
        avatar: this.myAvatarMeta(),
        profilePort: this.profileServer?.port ?? 0,
      }),
      autoKnock: true,
      onEvent: (e) => {
        if (this.client === client) this.onClientEvent(e);
      },
    });
    this.client = client;
    client.connect();
    this.emit();
    return { ok: true };
  }

  private onClientEvent(e: RoomClientEvent): void {
    switch (e.type) {
      case 'welcome':
        this.knocking = { roomName: e.room.name, ownerName: e.room.ownerName };
        if (this.memberRoom) this.memberRoom.name = e.room.name;
        break;
      case 'knock-pending':
        break;
      case 'knock-result':
        if (!e.accepted) {
          const text =
            e.reason === 'full'
              ? `A sala está cheia (${MAX_ROOM_PARTICIPANTS} pessoas).`
              : e.reason === 'timeout'
                ? 'Ninguém respondeu em 60 segundos. Tente de novo mais tarde.'
                : e.reason === 'closed'
                  ? 'A sala foi fechada.'
                  : 'O dono da sala recusou seu pedido.';
          this.setNotice('info', text);
          this.client = null;
          this.resetMember();
          this.mode = 'idle';
        }
        break;
      case 'joined':
        this.myMemberId = e.memberId;
        this.mode = 'member';
        // Voltando de uma queda enquanto transmitia: avisa a sala de novo.
        if (this.myShare.sharing) {
          this.client?.setShare(true, this.myShare.label, { screen: this.myShare.screen === true });
        }
        if (this.myMic !== 'on') this.client?.setMic(this.myMic);
        break;
      case 'signal':
        this.opts.onSignal?.(e.from, e.data);
        return;
      case 'chat-history':
      case 'chat-upsert':
      case 'chat-typing':
      case 'chat-error':
        this.onChatMessage(e);
        return;
      case 'room-state':
        if (this.memberRoom) {
          this.memberRoom.name = e.name;
          this.memberRoom.members = e.members.map((m) => ({
            ...m,
            isMe: m.id === this.myMemberId,
          }));
        }
        if (this.mode === 'reconnecting') this.mode = 'member';
        break;
      case 'reconnecting':
        this.mode = 'reconnecting';
        break;
      case 'room-closed':
        this.setNotice(
          'info',
          e.reason === 'owner_left'
            ? 'O dono fechou a sala.'
            : e.reason === 'removed'
              ? 'O dono tirou você da sala. Para voltar, bata na porta.'
              : 'A sala foi encerrada.',
        );
        this.client = null;
        this.resetMember();
        this.mode = 'idle';
        break;
      case 'ended':
        if (e.reason === 'lost') {
          this.setNotice(
            'error',
            'A conexão com a sala caiu e não voltou. A sala pode ter sido fechada ou o dono ficou sem internet.',
          );
        } else if (e.reason === 'unreachable') {
          this.setNotice(
            'error',
            'Não foi possível falar com essa sala. Confira se o Radmin está ligado nos dois computadores e se o Firewall do Windows permitiu o Trickster.',
          );
        } else if (e.reason === 'incompatible') {
          this.setNotice('error', e.detail ?? 'Versões diferentes do Trickster.');
        }
        if (this.mode !== 'idle') {
          this.client = null;
          this.resetMember();
          this.mode = 'idle';
        }
        break;
    }
    this.emit();
  }

  private resetMember(): void {
    this.resetChat();
    this.myShare = { sharing: false };
    this.memberRoom = null;
    this.myMemberId = null;
    this.knocking = null;
  }

  private onOwnRoomChange(): void {
    this.announceOwnRoom();
    this.emit();
  }

  private announceOwnRoom(): void {
    if (!this.server || !this.roomId) return;
    const s = this.server.snapshot();
    const owner = s.members.find((m) => m.isOwner);
    this.discovery?.announce({
      id: this.roomId,
      name: s.name,
      owner: owner?.name ?? 'Dono',
      count: s.members.length,
      max: MAX_ROOM_PARTICIPANTS,
      port: this.server.port,
    });
  }

  private async closeOwnRoom(): Promise<void> {
    this.myShare = { sharing: false };
    const server = this.server;
    this.server = null;
    this.roomId = null;
    this.discovery?.announce(null);
    if (server) await server.close('owner_left');
    this.hostFiles?.reset();
    this.resetChat();
  }

  /** Eu primeiro, depois os outros em ordem de nome. */
  private peopleList(myRoom: string | null): NetSnapshot['people'] {
    const name = this.opts.getDisplayName();
    const versions = new Map(this.versions().map((v) => [v.id, v]));
    const mine = this.opts.appVersion;
    const outdated = (v: string | null) => v === null || compareVersions(v, mine) < 0;
    const seen = new Set<string>();
    const others: NetSnapshot['people'] = (this.discovery?.listPeople() ?? []).map((p) => {
      seen.add(p.id);
      const version = versions.get(p.id)?.app ?? null;
      return {
        id: p.id,
        name: p.name,
        roomName: p.room,
        me: false,
        avatar: this.viewFor(p.avatar, p.host, p.profilePort),
        version,
        outdated: outdated(version),
      };
    });
    // Quem só manda o aviso de versão (versão que já não entra nas minhas salas).
    for (const v of versions.values()) {
      if (seen.has(v.id)) continue;
      others.push({
        id: v.id,
        name: v.name,
        roomName: null,
        me: false,
        avatar: null,
        version: v.app,
        outdated: outdated(v.app),
      });
    }
    others.sort((a, b) => a.name.localeCompare(b.name));
    const me =
      name && this.net
        ? [
            {
              id: this.presenceId,
              name,
              roomName: myRoom,
              me: true,
              avatar: this.myView(),
              version: mine,
              outdated: false,
            },
          ]
        : [];
    return [...me, ...others.slice(0, 60)];
  }

  /** Avisos de versão vistos na rede (0.4.10). */
  versions(): FoundVersion[] {
    return this.discovery?.listVersions() ?? [];
  }

  /** Atualiza meu "estou aqui" (nome, sala e foto atuais). */
  private updatePresence(myRoom: string | null): void {
    const name = this.opts.getDisplayName();
    const port = this.profileServer?.port ?? 0;
    this.discovery?.setBeacon(
      name
        ? {
            id: this.presenceId,
            name,
            app: this.opts.appVersion,
          }
        : null,
    );
    this.discovery?.setPresence(
      name
        ? {
            id: this.presenceId,
            name,
            room: myRoom,
            avatar: this.myAvatarMeta(),
            ...(port > 0 ? { profilePort: port } : {}),
          }
        : null,
    );
  }

  // ── Fotos de perfil (0.4.8) ───────────────────────────────────────────────

  private myAvatarMeta(): AvatarMeta | null {
    const a = this.opts.getAvatar?.();
    return a ? { hash: a.hash, crop: a.crop } : null;
  }

  private myView(): AvatarView | null {
    const a = this.opts.getAvatar?.();
    if (!a || !this.opts.avatars?.get(a.hash)) return null;
    return { src: avatarSrc(a.hash), crop: a.crop, gif: a.ext === 'gif' };
  }

  /** Foto de outra pessoa: só aparece depois de baixada (enquanto isso, a inicial). */
  private viewFor(
    meta: AvatarMeta | null | undefined,
    host: string,
    port: number | undefined,
  ): AvatarView | null {
    const store = this.opts.avatars;
    if (!meta || !store) return null;
    const file = store.get(meta.hash);
    if (file) return { src: avatarSrc(meta.hash), crop: meta.crop, gif: file.ext === 'gif' };
    void store.ensure(meta.hash, host, port ?? 0);
    return null;
  }

  private toView(m: Member, isMe: boolean): RoomMemberView {
    return {
      id: m.id,
      name: m.name,
      card: m.card,
      isOwner: m.isOwner,
      isMe,
      connected: m.connected,
      sharing: m.sharing,
      ...(m.shareLabel ? { shareLabel: m.shareLabel } : {}),
      ...(m.shareScreen ? { shareScreen: true } : {}),
      ...(m.controlledBy ? { controlledBy: m.controlledBy } : {}),
      mic: m.mic,
      avatar: isMe ? this.myView() : this.viewFor(m.avatar, m.addr, m.profilePort),
      rtt: m.rtt,
    };
  }

  private discoveredList(): DiscoveredRoom[] {
    const list: DiscoveredRoom[] = (this.discovery?.list() ?? []).map((r) => ({
      key: r.id,
      name: r.name,
      ownerName: r.owner,
      count: r.count,
      max: r.max,
      host: r.host,
      port: r.port,
      mine: false,
    }));
    if (this.server && this.roomId) {
      const s = this.server.snapshot();
      list.push({
        key: this.roomId,
        name: s.name,
        ownerName: s.members.find((m) => m.isOwner)?.name ?? '',
        count: s.members.length,
        max: MAX_ROOM_PARTICIPANTS,
        host: this.server.host,
        port: this.server.port,
        mine: true,
      });
    }
    return list.sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name));
  }

  private async refreshNetwork(): Promise<void> {
    let found: RadminInterface | null = null;
    try {
      found = this.opts.findNetwork();
    } catch (err) {
      this.opts.log.warn('Falha ao ler placas de rede', String(err));
    }
    if (found?.address === this.net?.address) return;

    this.opts.log.info('Rede do Radmin', {
      antes: this.net?.address ?? null,
      agora: found?.address ?? null,
    });
    if (this.mode === 'owner') {
      await this.closeOwnRoom();
      this.mode = 'idle';
      this.setNotice('error', 'A rede do Radmin mudou ou desligou. Sua sala foi fechada.');
    }
    await this.discovery?.stop();
    this.discovery = null;
    await this.profileServer?.stop();
    this.profileServer = null;
    this.net = found;
    if (found) {
      const port = this.opts.discoveryListenPort ?? DISCOVERY_PORT;
      const targets = this.opts.discoveryTargets?.(found) ?? [
        { address: DISCOVERY_MULTICAST_GROUP, port: DISCOVERY_PORT },
        { address: found.broadcast, port: DISCOVERY_PORT },
      ];
      const d = new Discovery({
        host: found.address,
        listenPort: port,
        targets,
        ...(this.opts.discoveryTargets ? {} : { multicastGroup: DISCOVERY_MULTICAST_GROUP }),
        log: this.opts.log,
        onChange: () => {
          this.emit();
        },
      });
      try {
        await d.start();
        this.discovery = d;
      } catch (err) {
        this.opts.log.error('Não foi possível iniciar a busca de salas', err);
        this.setNotice('error', 'Não foi possível procurar salas nesta rede.');
      }
      if (this.opts.avatars) {
        const ps = new ProfileServer({
          host: found.address,
          port: this.opts.profilePort ?? PROFILE_PORT,
          store: this.opts.avatars,
          currentHash: () => this.opts.getAvatar?.()?.hash ?? null,
          chat: () =>
            this.mode === 'owner' && this.server && this.hostFiles
              ? {
                  auth: (token: string) => this.server?.memberByToken(token) ?? null,
                  files: this.hostFiles,
                }
              : null,
          log: this.opts.log,
        });
        try {
          await ps.start();
          this.profileServer = ps;
        } catch (err) {
          this.opts.log.warn('[perfil] não foi possível abrir o balcão da foto', String(err));
        }
      }
    }
    this.emit();
  }

  private setNotice(kind: Notice['kind'], text: string): void {
    this.noticeSeq += 1;
    this.notice = { id: this.noticeSeq, kind, text };
  }

  /** Junta várias mudanças seguidas num envio só. */
  private emit(): void {
    if (this.emitQueued) return;
    this.emitQueued = true;
    queueMicrotask(() => {
      this.emitQueued = false;
      const snap = this.snapshot();
      this.updatePresence(snap.room?.name ?? null);
      this.opts.onSnapshot(snap);
    });
  }
}

function fail(message: string): ActionResult {
  return { ok: false, message };
}
