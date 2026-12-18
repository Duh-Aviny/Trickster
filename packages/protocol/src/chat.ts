import { z } from 'zod';
import {
  CHAT_FILE_MAX_BYTES,
  CHAT_FILE_NAME_MAX,
  CHAT_FILES_PER_MESSAGE,
  CHAT_QUOTE_MAX,
  CHAT_REACTIONS_MAX,
  CHAT_TEXT_MAX,
  DISPLAY_NAME_MAX,
  MAX_ROOM_PARTICIPANTS,
} from './constants.js';

/**
 * Chat de texto da sala (0.5.0, Etapa 5.14). As mensagens vivem no servidor da sala (no PC
 * do dono) enquanto a sala estiver aberta: quem entra depois recebe o histórico; a sala
 * fechou, tudo some. Arquivos ficam numa pasta temporária do dono (ver D-190).
 */

const hexId = z.string().regex(/^[a-f0-9]{8,64}$/);

/** Texto do chat: sem caracteres de controle, exceto quebra de linha e tab. */
export const chatTextSchema = z
  .string()
  .max(CHAT_TEXT_MAX)
  .regex(/^(?:[^\p{Cc}]|[\n\t])*$/u, 'Texto com caracteres inválidos');

/**
 * Um emoji de reação: curto e feito de figurinhas (não deixa reagir com texto qualquer).
 * Aceita emoji com tom de pele, bandeiras e combinações (👨‍👩‍👧).
 */
export const emojiSchema = z
  .string()
  .min(1)
  .max(32)
  .refine(
    (s) => /\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]️?⃣/u.test(s),
    'Não é um emoji',
  )
  .refine((s) => !/[\p{L}\p{Cc}\s]/u.test(s.replace(/‍|️|⃣/g, '')), 'Não é um emoji');

/** Que tipo de arquivo é (decidido pelo PC do dono olhando o conteúdo, não o nome). */
export const chatFileKindSchema = z.enum(['image', 'gif', 'video', 'file']);
export type ChatFileKind = z.infer<typeof chatFileKindSchema>;

export const chatFileSchema = z.strictObject({
  id: hexId,
  name: z
    .string()
    .min(1)
    .max(CHAT_FILE_NAME_MAX)
    .regex(/^[^\p{Cc}\\/:*?"<>|]+$/u, 'Nome de arquivo inválido'),
  size: z.number().int().min(0).max(CHAT_FILE_MAX_BYTES),
  kind: chatFileKindSchema,
  /** Tipo para o navegador mostrar (image/png, video/mp4…); vazio para arquivos comuns. */
  mime: z.string().max(80),
});
export type ChatFile = z.infer<typeof chatFileSchema>;

/** Pedaço da mensagem respondida (fica guardado mesmo se a original for apagada depois). */
export const chatQuoteSchema = z.strictObject({
  id: hexId,
  name: z.string().min(1).max(DISPLAY_NAME_MAX),
  text: z.string().max(CHAT_QUOTE_MAX * 2 + 1),
  /** A mensagem original tinha arquivos (mostra "📎 arquivo" quando não há texto). */
  files: z.number().int().min(0).max(CHAT_FILES_PER_MESSAGE),
});
export type ChatQuote = z.infer<typeof chatQuoteSchema>;

export const chatReactionSchema = z.strictObject({
  emoji: emojiSchema,
  /** Quem reagiu (ids das pessoas da sala). */
  by: z
    .array(hexId)
    .min(1)
    .max(MAX_ROOM_PARTICIPANTS * 4),
});
export type ChatReaction = z.infer<typeof chatReactionSchema>;

export const chatMessageSchema = z.strictObject({
  id: hexId,
  /** Id de quem mandou (pode já ter saído da sala). */
  from: hexId,
  /** Nome de quem mandou, guardado na hora (a pessoa pode sair). */
  name: z.string().min(1).max(DISPLAY_NAME_MAX),
  /** Horário no relógio do dono (ms). */
  at: z.number().int().nonnegative(),
  text: chatTextSchema,
  files: z.array(chatFileSchema).max(CHAT_FILES_PER_MESSAGE),
  /** Pessoas marcadas com @ (ids). */
  mentions: z.array(hexId).max(MAX_ROOM_PARTICIPANTS * 4),
  reply: chatQuoteSchema.nullable(),
  reactions: z.array(chatReactionSchema).max(CHAT_REACTIONS_MAX),
  edited: z.boolean(),
  deleted: z.boolean(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

/** O que alguém pede para a sala fazer no chat (vai dentro das mensagens de cliente). */
export const chatSendSchema = z.strictObject({
  type: z.literal('chat-send'),
  /** Número do rascunho no app de quem mandou (para trocar o "enviando…" pela mensagem). */
  cid: hexId,
  text: chatTextSchema,
  files: z.array(hexId).max(CHAT_FILES_PER_MESSAGE),
  mentions: z.array(hexId).max(MAX_ROOM_PARTICIPANTS * 4),
  replyTo: hexId.optional(),
});
export const chatEditSchema = z.strictObject({
  type: z.literal('chat-edit'),
  id: hexId,
  text: chatTextSchema,
  mentions: z.array(hexId).max(MAX_ROOM_PARTICIPANTS * 4),
});
export const chatDeleteSchema = z.strictObject({ type: z.literal('chat-delete'), id: hexId });
export const chatReactSchema = z.strictObject({
  type: z.literal('chat-react'),
  id: hexId,
  emoji: emojiSchema,
  on: z.boolean(),
});
export const chatTypingSchema = z.strictObject({ type: z.literal('chat-typing') });

export const chatActionSchema = z.discriminatedUnion('type', [
  chatSendSchema,
  chatEditSchema,
  chatDeleteSchema,
  chatReactSchema,
  chatTypingSchema,
]);
export type ChatAction = z.infer<typeof chatActionSchema>;

/** Corta o texto citado numa resposta (sem quebrar um emoji no meio). */
export function quoteText(text: string): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length > CHAT_QUOTE_MAX
    ? `${chars.slice(0, CHAT_QUOTE_MAX).join('')}…`
    : chars.join('');
}
