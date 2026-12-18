import { createSocket, type Socket } from 'node:dgram';
import {
  ANNOUNCE_INTERVAL_MS,
  ROOM_EXPIRY_MS,
  encodeAnnounce,
  encodePresence,
  encodeVersionBeacon,
  parseAnnounce,
  parsePresence,
  parseVersionBeacon,
  type Announce,
  type AvatarMeta,
  type Presence,
  type VersionBeacon,
} from '@tf/protocol';
import type { Logger } from '../logger';

/**
 * Busca de salas na rede do Radmin (UDP).
 * - Quem tem sala manda um aviso a cada 2 s (multicast + "todos da rede").
 * - Todos escutam e montam a lista; sala sem aviso por 7 s some.
 * O socket fica preso ao IP do Radmin (nunca 0.0.0.0).
 */

export interface DiscoveryTarget {
  address: string;
  port: number;
}

export interface DiscoveryOptions {
  host: string;
  listenPort: number;
  targets: DiscoveryTarget[];
  multicastGroup?: string;
  log: Logger;
  /** Chamado quando a lista muda. */
  onChange: () => void;
  now?: () => number;
}

export interface FoundRoom {
  id: string;
  name: string;
  owner: string;
  count: number;
  max: number;
  host: string;
  port: number;
  lastSeen: number;
}

export interface FoundPerson {
  id: string;
  name: string;
  room: string | null;
  host: string;
  lastSeen: number;
  avatar: AvatarMeta | null;
  profilePort: number;
}

type PresenceInfo = Omit<Presence, 't' | 'v'>;
type BeaconInfo = Omit<VersionBeacon, 't' | 'f'>;

/** Quem mandou aviso de versão (0.4.10): versão do app e, no PC que distribui, a oferta. */
export interface FoundVersion {
  id: string;
  name: string;
  app: string;
  host: string;
  offer: { version: string; port: number; size: number } | null;
  lastSeen: number;
}

export class Discovery {
  private socket: Socket | null = null;
  private timer: NodeJS.Timeout | null = null;
  private current: Omit<Announce, 't' | 'v'> | null = null;
  private readonly rooms = new Map<string, FoundRoom>();
  private readonly people = new Map<string, FoundPerson>();
  private readonly versions = new Map<string, FoundVersion>();
  private beacon: BeaconInfo | null = null;
  private lastBeaconSent = 0;
  /** Meu "estou aqui" (aba Rede). */
  private presence: PresenceInfo | null = null;
  private presenceKey = '';
  private lastPresenceSent = 0;
  private readonly now: () => number;

  constructor(private readonly opts: DiscoveryOptions) {
    this.now = opts.now ?? Date.now;
  }

  async start(): Promise<void> {
    const sock = createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('message', (buf, rinfo) => this.onMessage(buf, rinfo.address));
    sock.on('error', (err) => this.opts.log.warn('[busca] erro no UDP', err.message));
    await new Promise<void>((resolve, reject) => {
      sock.once('error', reject);
      sock.bind(this.opts.listenPort, this.opts.host, () => {
        sock.off('error', reject);
        resolve();
      });
    });
    try {
      sock.setBroadcast(true);
    } catch (err) {
      this.opts.log.warn('[busca] sem broadcast', String(err));
    }
    if (this.opts.multicastGroup) {
      try {
        sock.setMulticastInterface(this.opts.host);
        sock.setMulticastTTL(2);
        sock.setMulticastLoopback(true);
        sock.addMembership(this.opts.multicastGroup, this.opts.host);
      } catch (err) {
        this.opts.log.warn('[busca] multicast indisponível', String(err));
      }
    }
    this.socket = sock;
    this.timer = setInterval(() => this.tick(), ANNOUNCE_INTERVAL_MS / 2);
    this.timer.unref();
  }

  /** Começa (ou atualiza) o aviso da minha sala. null = parar de avisar. */
  announce(a: Omit<Announce, 't' | 'v'> | null): void {
    if (!a && this.current) this.send({ ...this.current, closing: true });
    this.current = a;
    if (a) this.send(a);
  }

  list(): FoundRoom[] {
    return [...this.rooms.values()];
  }

  /** Começa (ou atualiza) meu "estou aqui". Só envia na hora se algo mudou. null = parar. */
  setPresence(p: PresenceInfo | null): void {
    const key = p
      ? `${p.id}|${p.name}|${p.room ?? ''}|${JSON.stringify(p.avatar ?? null)}|${p.profilePort ?? 0}`
      : '';
    if (key === this.presenceKey) return;
    if (!p && this.presence) this.sendPresence({ ...this.presence, closing: true });
    this.presence = p;
    this.presenceKey = key;
    if (p) this.sendPresence(p);
  }

  /** Meu aviso de versão (0.4.10). Envia na hora e depois a cada 2 avisos normais. */
  setBeacon(b: BeaconInfo | null): void {
    const changed = JSON.stringify(b) !== JSON.stringify(this.beacon);
    this.beacon = b;
    if (b && changed) this.sendBeacon(b);
  }

  /** Avisos de versão dos outros (inclusive de versões que já não entram nas minhas salas). */
  listVersions(): FoundVersion[] {
    return [...this.versions.values()];
  }

  /** Outras pessoas com o app aberto na rede (sem eu). */
  listPeople(): FoundPerson[] {
    return [...this.people.values()];
  }

  async stop(): Promise<void> {
    const hadSomething = this.current !== null || this.presence !== null;
    if (this.beacon) this.sendBeacon({ ...this.beacon, closing: true });
    this.beacon = null;
    this.announce(null);
    this.setPresence(null);
    // Dá tempo dos avisos de despedida saírem antes de fechar o socket.
    if (hadSomething && this.socket) await new Promise((r) => setTimeout(r, 40));
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const sock = this.socket;
    this.socket = null;
    if (sock) await new Promise<void>((r) => sock.close(() => r()));
    this.rooms.clear();
    this.people.clear();
    this.versions.clear();
  }

  private lastSent = 0;
  private tick(): void {
    if (this.current && this.now() - this.lastSent >= ANNOUNCE_INTERVAL_MS - 50) {
      this.send(this.current);
    }
    if (this.presence && this.now() - this.lastPresenceSent >= ANNOUNCE_INTERVAL_MS - 50) {
      this.sendPresence(this.presence);
    }
    if (this.beacon && this.now() - this.lastBeaconSent >= ANNOUNCE_INTERVAL_MS * 2 - 50) {
      this.sendBeacon(this.beacon);
    }
    let changed = false;
    for (const [id, v] of this.versions) {
      if (this.now() - v.lastSeen > ROOM_EXPIRY_MS * 2) {
        this.versions.delete(id);
        changed = true;
      }
    }
    for (const [id, r] of this.rooms) {
      if (this.now() - r.lastSeen > ROOM_EXPIRY_MS) {
        this.rooms.delete(id);
        changed = true;
      }
    }
    for (const [id, p] of this.people) {
      if (this.now() - p.lastSeen > ROOM_EXPIRY_MS) {
        this.people.delete(id);
        changed = true;
      }
    }
    if (changed) this.opts.onChange();
  }

  private send(a: Omit<Announce, 't' | 'v'>): void {
    const sock = this.socket;
    if (!sock) return;
    this.lastSent = this.now();
    const buf = encodeAnnounce(a);
    for (const t of this.opts.targets) {
      sock.send(buf, t.port, t.address, (err) => {
        if (err) this.opts.log.warn('[busca] falha ao avisar', { to: t.address, err: err.message });
      });
    }
  }

  private sendPresence(p: PresenceInfo): void {
    const sock = this.socket;
    if (!sock) return;
    this.lastPresenceSent = this.now();
    const buf = encodePresence(p);
    for (const t of this.opts.targets) {
      sock.send(buf, t.port, t.address, (err) => {
        if (err)
          this.opts.log.warn('[busca] falha ao avisar presença', {
            to: t.address,
            err: err.message,
          });
      });
    }
  }

  private sendBeacon(b: BeaconInfo): void {
    const sock = this.socket;
    if (!sock) return;
    this.lastBeaconSent = this.now();
    const buf = encodeVersionBeacon(b);
    for (const t of this.opts.targets) {
      sock.send(buf, t.port, t.address, () => {});
    }
  }

  private onBeacon(b: VersionBeacon, from: string): void {
    if (this.beacon && b.id === this.beacon.id) return; // o meu
    if (b.closing) {
      if (this.versions.delete(b.id)) this.opts.onChange();
      return;
    }
    const prev = this.versions.get(b.id);
    const offer = b.offer
      ? { version: b.offer.version, port: b.offer.port, size: b.offer.size }
      : null;
    this.versions.set(b.id, {
      id: b.id,
      name: b.name,
      app: b.app,
      host: from,
      offer,
      lastSeen: this.now(),
    });
    if (
      !prev ||
      prev.app !== b.app ||
      prev.name !== b.name ||
      JSON.stringify(prev.offer) !== JSON.stringify(offer)
    ) {
      this.opts.onChange();
    }
  }

  private onPresence(p: Presence, from: string): void {
    if (this.presence && p.id === this.presence.id) return; // meu próprio aviso
    if (p.closing) {
      this.versions.delete(p.id);
      if (this.people.delete(p.id)) this.opts.onChange();
      return;
    }
    const prev = this.people.get(p.id);
    const avatar = p.avatar ?? null;
    this.people.set(p.id, {
      id: p.id,
      name: p.name,
      room: p.room,
      host: from,
      lastSeen: this.now(),
      avatar,
      profilePort: p.profilePort ?? 0,
    });
    if (
      !prev ||
      prev.name !== p.name ||
      prev.room !== p.room ||
      JSON.stringify(prev.avatar) !== JSON.stringify(avatar)
    ) {
      this.opts.onChange();
    }
  }

  private onMessage(buf: Buffer, from: string): void {
    const a = parseAnnounce(buf);
    if (!a) {
      const p = parsePresence(buf);
      if (p) {
        this.onPresence(p, from);
        return;
      }
      const v = parseVersionBeacon(buf);
      if (v) this.onBeacon(v, from);
      return;
    }
    if (this.current && a.id === this.current.id) return; // meu próprio aviso
    if (a.closing) {
      if (this.rooms.delete(a.id)) this.opts.onChange();
      return;
    }
    const prev = this.rooms.get(a.id);
    const next: FoundRoom = {
      id: a.id,
      name: a.name,
      owner: a.owner,
      count: a.count,
      max: a.max,
      // Usa o endereço de onde o aviso veio (não confia num IP escrito dentro do aviso).
      host: from,
      port: a.port,
      lastSeen: this.now(),
    };
    this.rooms.set(a.id, next);
    if (
      !prev ||
      prev.name !== next.name ||
      prev.count !== next.count ||
      prev.owner !== next.owner ||
      prev.host !== next.host
    ) {
      this.opts.onChange();
    }
  }
}
