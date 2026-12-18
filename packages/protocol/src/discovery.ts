import { z } from 'zod';
import { MAX_ANNOUNCE_BYTES, MAX_ROOM_PARTICIPANTS, PROTOCOL_VERSION } from './constants.js';
import { avatarMetaSchema, displayNameSchema, idSchema, roomNameSchema } from './signaling.js';

/**
 * Anúncio de sala na rede do Radmin (UDP). Cada app dono de sala manda isto de tempos em
 * tempos; os outros apps montam a lista "Salas na rede". Não leva nada secreto.
 */
export const announceSchema = z.strictObject({
  t: z.literal('tf-room'),
  v: z.number().int().positive(),
  /** Identificador da sala (muda a cada sala criada). */
  id: idSchema,
  name: roomNameSchema,
  owner: displayNameSchema,
  count: z.number().int().min(0).max(MAX_ROOM_PARTICIPANTS),
  max: z.number().int().positive().max(MAX_ROOM_PARTICIPANTS),
  port: z.number().int().min(1).max(65_535),
  /** true no último aviso, quando a sala fecha. */
  closing: z.boolean().optional(),
});
export type Announce = z.infer<typeof announceSchema>;

export function encodeAnnounce(a: Omit<Announce, 't' | 'v'>): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ t: 'tf-room', v: PROTOCOL_VERSION, ...a }));
}

/** Lê um anúncio recebido. Nunca lança exceção; ignora versões diferentes. */
export function parseAnnounce(buf: Uint8Array): Announce | null {
  if (buf.byteLength > MAX_ANNOUNCE_BYTES) return null;
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(buf));
  } catch {
    return null;
  }
  const r = announceSchema.safeParse(data);
  if (!r.success || r.data.v !== PROTOCOL_VERSION) return null;
  return r.data;
}

/**
 * Aviso "estou aqui" (0.4.6, aba Rede): todo app aberto na rede do Radmin manda isto de
 * tempos em tempos, com ou sem sala. Versões antigas ignoram (o `t` é diferente).
 */
export const presenceSchema = z.strictObject({
  t: z.literal('tf-here'),
  v: z.number().int().positive(),
  /** Identificador desta execução do app (muda a cada vez que abre). */
  id: idSchema,
  name: displayNameSchema,
  /** Nome da sala onde a pessoa está, ou null (no Início). */
  room: roomNameSchema.nullable(),
  /** Foto de perfil (0.4.8): quem quiser busca no PROFILE_PORT de quem mandou. */
  avatar: avatarMetaSchema.nullable().optional(),
  profilePort: z.number().int().min(1).max(65_535).optional(),
  /** true no último aviso, quando o app fecha ou sai da rede. */
  closing: z.boolean().optional(),
});
export type Presence = z.infer<typeof presenceSchema>;

export function encodePresence(p: Omit<Presence, 't' | 'v'>): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ t: 'tf-here', v: PROTOCOL_VERSION, ...p }));
}

/** Lê um "estou aqui" recebido. Nunca lança exceção; ignora versões diferentes. */
export function parsePresence(buf: Uint8Array): Presence | null {
  if (buf.byteLength > MAX_ANNOUNCE_BYTES) return null;
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(buf));
  } catch {
    return null;
  }
  const r = presenceSchema.safeParse(data);
  if (!r.success || r.data.v !== PROTOCOL_VERSION) return null;
  return r.data;
}

/**
 * Aviso de versão (0.4.10, D-163): "estou com a versão X" e, só no PC do dono do projeto,
 * "tenho a versão Y para dar". Feito para NUNCA mudar de jeito incompatível: não depende da
 * versão do protocolo das salas e aceita campos novos no futuro (objeto "solto"). Assim uma
 * versão bem antiga ainda consegue achar a atualização mesmo quando já não entra nas salas.
 */
const appVersionSchema = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/);
export const versionBeaconSchema = z.looseObject({
  t: z.literal('tf-ver'),
  f: z.literal(1),
  id: z.string().regex(/^[a-zA-Z0-9_-]{4,80}$/),
  name: z.string().trim().min(1).max(40),
  app: appVersionSchema,
  /** Só no PC que distribui: versão do instalador, porta do balcão e tamanho em bytes. */
  offer: z
    .looseObject({
      version: appVersionSchema,
      port: z.number().int().min(1).max(65_535),
      size: z
        .number()
        .int()
        .min(1)
        .max(400 * 1024 * 1024),
    })
    .optional(),
  /** true no último aviso, quando o app fecha. */
  closing: z.boolean().optional(),
});
export type VersionBeacon = z.infer<typeof versionBeaconSchema>;

export function encodeVersionBeacon(b: Omit<VersionBeacon, 't' | 'f'>): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ t: 'tf-ver', f: 1, ...b }));
}

/** Lê um aviso de versão. Nunca lança exceção. */
export function parseVersionBeacon(buf: Uint8Array): VersionBeacon | null {
  if (buf.byteLength > MAX_ANNOUNCE_BYTES) return null;
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(buf));
  } catch {
    return null;
  }
  const r = versionBeaconSchema.safeParse(data);
  return r.success ? r.data : null;
}
