import { z } from 'zod';
import { cardSchema } from './cards.js';
import {
  chatDeleteSchema,
  chatEditSchema,
  chatMessageSchema,
  chatReactSchema,
  chatSendSchema,
  chatTypingSchema,
} from './chat.js';
import { controlSignalSchemas } from './control.js';
import {
  DISPLAY_NAME_MAX,
  DISPLAY_NAME_MIN,
  MAX_ROOM_PARTICIPANTS,
  MAX_SDP_LENGTH,
  MAX_SIGNALING_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  SHARE_LABEL_MAX,
  ROOM_NAME_MAX,
  ROOM_NAME_MIN,
} from './constants.js';

/**
 * Mensagens do "ponto de encontro" (servidor de sala, embutido no app do dono).
 * Etapa 2: apresentação (hello/welcome) e ping.
 * Etapa 3: bater na porta, resposta do dono, lista de participantes, sair, sala fechada,
 * volta depois de queda (resumeToken).
 * Etapa 4: troca de dados do WebRTC da tela. Etapa 5: voz (uma conexão por par de pessoas)
 * e estado do microfone de cada um.
 */

export const displayNameSchema = z
  .string()
  .trim()
  .min(DISPLAY_NAME_MIN)
  .max(DISPLAY_NAME_MAX)
  // Sem caracteres de controle.
  .regex(/^[^\p{Cc}]+$/u, 'Nome contém caracteres inválidos');

export const roomNameSchema = z
  .string()
  .trim()
  .min(ROOM_NAME_MIN)
  .max(ROOM_NAME_MAX)
  .regex(/^[^\p{Cc}]+$/u, 'Nome contém caracteres inválidos');

/** Identificador aleatório (hex) usado para pessoas, pedidos e retomada. */
export const idSchema = z.string().regex(/^[a-f0-9]{8,64}$/);

/**
 * Conversa de vídeo entre duas pessoas (Etapa 4), repassada pela sala sem ser lida:
 * quem assiste pede ("watch"), quem transmite oferece ("offer"), quem assiste responde
 * ("answer"), os dois trocam caminhos de rede ("ice") e qualquer um encerra ("bye").
 * Cada "sessão" é um par transmissor → espectador.
 */
export const shareLabelSchema = z
  .string()
  .trim()
  .min(1)
  .max(SHARE_LABEL_MAX)
  .regex(/^[^\p{Cc}]+$/u);

/** O que quem assiste quer receber (cada espectador tem a sua qualidade). */
export const viewPrefsSchema = z.strictObject({
  /** Altura máxima da imagem em pixels (ex.: 1080, 720, 480). */
  maxHeight: z.number().int().min(144).max(2160),
  fps: z.union([z.literal(30), z.literal(60)]),
});
export type ViewPrefs = z.infer<typeof viewPrefsSchema>;

/** Um caminho de rede do WebRTC. */
export const iceCandidateSchema = z.strictObject({
  candidate: z.string().max(1_000),
  sdpMid: z.string().max(64).nullable(),
  sdpMLineIndex: z.number().int().min(0).max(64).nullable(),
});

/** Microfone de cada pessoa: ligado, no mudo, ou ensurdecido (não ouve nem fala). */
/**
 * Recorte da foto de perfil (0.4.8): o arquivo original não é cortado (assim o GIF continua
 * animado); cada app mostra igual a partir destes números. zoom 1–4; x/y de -1 a 1
 * (quanto da sobra da imagem andar para cada lado).
 */
export const avatarCropSchema = z.strictObject({
  x: z.number().min(-1).max(1),
  y: z.number().min(-1).max(1),
  zoom: z.number().min(1).max(4),
});
export type AvatarCrop = z.infer<typeof avatarCropSchema>;

/** Foto de perfil anunciada: etiqueta (resumo do arquivo) + recorte. */
export const avatarMetaSchema = z.strictObject({
  hash: z.string().regex(/^[a-f0-9]{32}$/),
  crop: avatarCropSchema,
});
export type AvatarMeta = z.infer<typeof avatarMetaSchema>;

export const micStateSchema = z.enum(['on', 'muted', 'deaf']);
export type MicState = z.infer<typeof micStateSchema>;

export const signalDataSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('watch'),
    session: idSchema,
    /** Plano B: pedir um formato de vídeo mais garantido (sem a placa de vídeo). */
    codec: z.enum(['auto', 'vp8']).optional(),
    prefs: viewPrefsSchema.optional(),
  }),
  /** Quem assiste mudou a qualidade/quadros durante a transmissão. */
  z.strictObject({ kind: z.literal('prefs'), session: idSchema, prefs: viewPrefsSchema }),
  z.strictObject({
    kind: z.literal('offer'),
    session: idSchema,
    sdp: z.string().min(1).max(MAX_SDP_LENGTH),
  }),
  z.strictObject({
    kind: z.literal('answer'),
    session: idSchema,
    sdp: z.string().min(1).max(MAX_SDP_LENGTH),
  }),
  z.strictObject({ kind: z.literal('ice'), session: idSchema, candidate: iceCandidateSchema }),
  z.strictObject({ kind: z.literal('bye'), session: idSchema }),
  // Voz (Etapa 5): uma conexão por par de pessoas da sala; quem tem o id menor oferece.
  z.strictObject({
    kind: z.literal('voice-offer'),
    session: idSchema,
    sdp: z.string().min(1).max(MAX_SDP_LENGTH),
  }),
  z.strictObject({
    kind: z.literal('voice-answer'),
    session: idSchema,
    sdp: z.string().min(1).max(MAX_SDP_LENGTH),
  }),
  z.strictObject({
    kind: z.literal('voice-ice'),
    session: idSchema,
    candidate: iceCandidateSchema,
  }),
  z.strictObject({ kind: z.literal('voice-bye'), session: idSchema }),
  // Etapa 6 (v6): pedido, resposta e fim do controle remoto.
  ...controlSignalSchemas,
]);
export type SignalData = z.infer<typeof signalDataSchema>;

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('hello'),
    protocolVersion: z.number().int().positive(),
    appVersion: z.string().min(1).max(32),
    displayName: displayNameSchema,
    /** Enviado ao voltar depois de uma queda, para recuperar o lugar sem bater de novo. */
    resumeToken: idSchema.optional(),
    /** Foto de perfil (0.4.8). */
    avatar: avatarMetaSchema.nullable().optional(),
    /** Porta onde esta pessoa entrega a foto (normalmente PROFILE_PORT). */
    profilePort: z.number().int().min(1).max(65_535).optional(),
  }),
  z.strictObject({
    type: z.literal('ping'),
    t: z.number().int().nonnegative(),
    /** 0.5.0: atraso medido no ping anterior (ms), para o sinal de conexão de cada um. */
    rtt: z.number().int().min(0).max(60_000).optional(),
  }),
  z.strictObject({ type: z.literal('knock') }),
  z.strictObject({ type: z.literal('cancel-knock') }),
  z.strictObject({ type: z.literal('leave') }),
  /** Começou/parou de transmitir a tela (só participantes). */
  z.strictObject({
    type: z.literal('share-state'),
    sharing: z.boolean(),
    label: shareLabelSchema.optional(),
    /** v6: transmitindo a tela inteira (só assim dá para pedir controle). */
    screen: z.boolean().optional(),
    /** v6: quem está controlando a minha tela agora (null/ausente = ninguém). */
    controller: idSchema.nullable().optional(),
  }),
  /** Ligou/desligou o microfone ou ensurdeceu (os outros veem o ícone). */
  z.strictObject({ type: z.literal('mic-state'), mic: micStateSchema }),
  /** Trocou a foto de perfil (ou tirou: null). */
  z.strictObject({ type: z.literal('profile'), avatar: avatarMetaSchema.nullable() }),
  /** Mensagem de vídeo/voz para outra pessoa da sala (repassada pelo servidor). */
  z.strictObject({ type: z.literal('signal'), to: idSchema, data: signalDataSchema }),
  // ── 0.5.0: chat de texto (só participantes) ──
  chatSendSchema,
  chatEditSchema,
  chatDeleteSchema,
  chatReactSchema,
  chatTypingSchema,
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

export const errorCodeSchema = z.enum([
  'invalid_message',
  'message_too_large',
  'incompatible_version',
  'not_identified',
  'already_identified',
  'server_error',
  'not_member',
]);

export const memberSchema = z.strictObject({
  id: idSchema,
  name: displayNameSchema,
  card: cardSchema,
  isOwner: z.boolean(),
  /** false enquanto a pessoa caiu e ainda está dentro do tempo de volta. */
  connected: z.boolean(),
  /** Está transmitindo a tela agora. */
  sharing: z.boolean(),
  shareLabel: shareLabelSchema.optional(),
  /** v6: transmitindo a tela inteira. */
  shareScreen: z.boolean().optional(),
  /** v6: quem está controlando a tela dessa pessoa. */
  controlledBy: idSchema.optional(),
  mic: micStateSchema,
  /** Endereço (Radmin) da pessoa: de onde os outros buscam a foto dela. */
  addr: z.string().max(64),
  /** Porta da foto dessa pessoa (0 = não informou). */
  profilePort: z.number().int().min(0).max(65_535),
  avatar: avatarMetaSchema.nullable(),
  /** 0.5.0: atraso até o dono (ms); null = é o dono ou ainda não mediu. */
  rtt: z.number().int().min(0).max(60_000).nullable(),
});
export type Member = z.infer<typeof memberSchema>;

export const roomInfoSchema = z.strictObject({
  name: roomNameSchema,
  ownerName: displayNameSchema,
  count: z.number().int().min(0).max(MAX_ROOM_PARTICIPANTS),
  max: z.number().int().positive(),
});
export type RoomInfo = z.infer<typeof roomInfoSchema>;

export const knockResultReasonSchema = z.enum(['refused', 'timeout', 'full', 'closed']);
export type KnockResultReason = z.infer<typeof knockResultReasonSchema>;

export const roomClosedReasonSchema = z.enum(['owner_left', 'owner_lost', 'removed']);
export type RoomClosedReason = z.infer<typeof roomClosedReasonSchema>;
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const serverMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('welcome'),
    protocolVersion: z.number().int().positive(),
    serverVersion: z.string(),
    sessionId: z.string().min(1),
    room: roomInfoSchema,
  }),
  z.strictObject({ type: z.literal('knock-pending') }),
  z.strictObject({
    type: z.literal('knock-result'),
    accepted: z.boolean(),
    reason: knockResultReasonSchema.optional(),
  }),
  z.strictObject({
    type: z.literal('joined'),
    memberId: idSchema,
    resumeToken: idSchema,
  }),
  z.strictObject({
    type: z.literal('room-state'),
    name: roomNameSchema,
    members: z.array(memberSchema).max(MAX_ROOM_PARTICIPANTS),
  }),
  z.strictObject({
    type: z.literal('room-closed'),
    reason: roomClosedReasonSchema,
  }),
  z.strictObject({ type: z.literal('signal'), from: idSchema, data: signalDataSchema }),
  z.strictObject({
    type: z.literal('pong'),
    t: z.number().int().nonnegative(),
  }),
  // ── 0.5.0: chat ──
  /** Histórico em pedaços (first = começa do zero). Chega ao entrar e ao voltar de uma queda. */
  z.strictObject({
    type: z.literal('chat-history'),
    first: z.boolean(),
    messages: z.array(chatMessageSchema).max(100),
  }),
  /** Mensagem nova ou mudada (editada, apagada, reação). cid = rascunho de quem mandou. */
  z.strictObject({
    type: z.literal('chat-upsert'),
    message: chatMessageSchema,
    cid: idSchema.optional(),
  }),
  /** Alguém está digitando (vale por alguns segundos). */
  z.strictObject({ type: z.literal('chat-typing'), from: idSchema }),
  /** O pedido não deu certo (ex.: arquivo sumiu, sala cheia de arquivos). */
  z.strictObject({
    type: z.literal('chat-error'),
    cid: idSchema.optional(),
    message: z.string().max(300),
  }),
  z.strictObject({
    type: z.literal('error'),
    code: errorCodeSchema,
    message: z.string(),
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: 'invalid_message' | 'message_too_large'; detail: string };

/** Valida uma mensagem recebida do cliente (texto JSON). Nunca lança exceção. */
export function parseClientMessage(raw: string): ParseResult<ClientMessage> {
  // Checagem rápida antes de medir em bytes (cada caractere ocupa ao menos 1 byte).
  if (raw.length > MAX_SIGNALING_MESSAGE_BYTES || utf8Length(raw) > MAX_SIGNALING_MESSAGE_BYTES) {
    return { ok: false, code: 'message_too_large', detail: 'Mensagem grande demais' };
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, code: 'invalid_message', detail: 'JSON inválido' };
  }
  const result = clientMessageSchema.safeParse(data);
  if (!result.success) {
    return { ok: false, code: 'invalid_message', detail: result.error.issues[0]?.message ?? '' };
  }
  return { ok: true, value: result.data };
}

/** Valida uma mensagem recebida do servidor (texto JSON). Nunca lança exceção. */
export function parseServerMessage(raw: string): ParseResult<ServerMessage> {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, code: 'invalid_message', detail: 'JSON inválido' };
  }
  const result = serverMessageSchema.safeParse(data);
  if (!result.success) {
    return { ok: false, code: 'invalid_message', detail: result.error.issues[0]?.message ?? '' };
  }
  return { ok: true, value: result.data };
}

const encoder = new TextEncoder();
function utf8Length(text: string): number {
  return encoder.encode(text).length;
}

export function isCompatibleProtocol(version: number): boolean {
  return version === PROTOCOL_VERSION;
}
