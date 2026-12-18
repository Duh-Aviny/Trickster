import { z } from 'zod';

/**
 * Contrato IPC do Laboratório (lista fechada, validada no processo principal).
 * O Laboratório é uma ferramenta de teste (Etapa 2.5) e tem permissões que o
 * Trickster de verdade NÃO tem (tela, microfone, mouse/teclado automáticos).
 */

export const TEST_IDS = [
  't1-som-por-app',
  't2-som-plano-b',
  't3-mouse-teclado',
  't4-quem-mexeu',
  't5-tela-video',
  't6-radmin',
  't7-dispositivos',
  't8-microfone',
] as const;
export const testIdSchema = z.enum(TEST_IDS);
export type TestId = z.infer<typeof testIdSchema>;

export const statusSchema = z.enum(['ok', 'parcial', 'falhou', 'info', 'indisponivel', 'pulado']);
export type TestStatus = z.infer<typeof statusSchema>;

const rectSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
});
export type ClientRect = z.infer<typeof rectSchema>;

const fileNameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,80}\.(wav|webm|txt|json)$/i, 'nome de arquivo inválido');

export const labContract = {
  'lab:info': { request: z.undefined() },
  'lab:audio-sessions': { request: z.undefined() },
  'lab:audio-devices': { request: z.undefined() },
  'lab:audio-capture': {
    request: z.strictObject({
      mode: z.enum(['include', 'exclude']),
      pids: z.array(z.number().int().positive()).min(1).max(16),
      seconds: z.number().int().min(1).max(15),
      tone: z.number().positive().max(20_000).optional(),
      file: fileNameSchema,
    }),
  },
  'lab:self-pid': { request: z.undefined() },
  'lab:input-run': {
    request: z.strictObject({ target: rectSchema, textBox: rectSchema }),
  },
  'lab:input-abort': { request: z.undefined() },
  'lab:hooks-start': { request: z.undefined() },
  'lab:hooks-stop': { request: z.undefined() },
  'lab:inject': {
    request: z.strictObject({
      what: z.enum(['f8', 'ctrl-alt-space', 'mouse-nudge']),
    }),
  },
  'lab:priority-run': {
    request: z.strictObject({ area: rectSchema, seconds: z.number().int().min(3).max(30) }),
  },
  'lab:radmin': { request: z.undefined() },
  'lab:save-result': {
    request: z.strictObject({
      test: testIdSchema,
      status: statusSchema,
      summary: z.string().max(500),
      data: z.unknown(),
    }),
  },
  'lab:save-file': {
    request: z.strictObject({ file: fileNameSchema, bytes: z.instanceof(Uint8Array) }),
  },
  'lab:read-file': { request: z.strictObject({ file: fileNameSchema }) },
  'lab:open-folder': { request: z.undefined() },
  // ── Caixa de ferramentas (Etapa LAB-FERRAMENTAS) ──
  /** 📋 Copia o registro do Trickster + resumo do PC para a pasta do laboratório. */
  'tool:send-log': { request: z.undefined() },
  /** 👻 Lista os Trickster abertos. */
  'tool:processes': { request: z.undefined() },
  /** 👻 Encerra todos os Trickster (a interface confirma antes). */
  'tool:kill-tf': { request: z.undefined() },
  /** 🌐 Escuta os anúncios de salas e confere a porta da sala. */
  'tool:net-scan': { request: z.strictObject({ seconds: z.number().int().min(1).max(15) }) },
} as const;

export type LabChannel = keyof typeof labContract;
export const LAB_CHANNELS = Object.keys(labContract) as LabChannel[];

/** Eventos enviados do processo principal para a interface. */
export type LabEvent =
  | { kind: 'hook-key'; injected: boolean; tagged: boolean; vk: number; down: boolean }
  | { kind: 'hook-mouse'; injected: number; physical: number }
  | { kind: 'emergency'; injected: boolean }
  | { kind: 'priority'; state: 'running' | 'paused' | 'resumed' | 'finished'; t: number }
  | { kind: 'input-step'; step: string };
