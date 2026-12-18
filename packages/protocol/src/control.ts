import { z } from 'zod';

/**
 * Etapa 6 — controle remoto (protocolo v6).
 *
 * Pedido, resposta e fim viajam pela sala (mensagens `signal`, repassadas pelo servidor).
 * Os movimentos/cliques/teclas viajam DIRETO entre quem controla e quem transmite, pelos
 * canais de dados da mesma conexão do vídeo. Quem decide se vale é sempre o PC de quem
 * transmite (processo principal), nunca o de quem controla.
 */

/** Pedido sem resposta some sozinho. */
export const CONTROL_REQUEST_TIMEOUT_MS = 30_000;
/** Depois de recusar, o mesmo pedido só pode voltar depois disto. */
export const CONTROL_RETRY_COOLDOWN_MS = 10_000;
/** Máximo de eventos aceitos por segundo (proteção contra enxurrada). */
export const CONTROL_MAX_EVENTS_PER_SECOND = 600;
/** Eventos por lote (interface → processo principal). */
export const CONTROL_MAX_BATCH = 64;

const unit = z.number().min(0).max(1);

/** Um evento de quem controla (coordenadas 0–1 dentro da tela transmitida). */
export const controlInputSchema = z.discriminatedUnion('t', [
  /** Mover (canal rápido; `s` = número de sequência, fora de ordem é descartado). */
  z.strictObject({ t: z.literal('m'), x: unit, y: unit, s: z.number().int().min(0) }),
  /** Botão: 0 esquerdo, 1 do meio, 2 direito. */
  z.strictObject({
    t: z.literal('b'),
    b: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    d: z.boolean(),
    x: unit,
    y: unit,
  }),
  /** Rodinha (unidades do Windows: 120 = um "clique" da rodinha). */
  z.strictObject({
    t: z.literal('w'),
    dx: z.number().int().min(-1200).max(1200),
    dy: z.number().int().min(-1200).max(1200),
  }),
  /** Tecla pelo lugar físico (KeyboardEvent.code). */
  z.strictObject({
    t: z.literal('k'),
    c: z
      .string()
      .min(1)
      .max(24)
      .regex(/^[A-Za-z0-9]+$/),
    d: z.boolean(),
  }),
]);
export type ControlInput = z.infer<typeof controlInputSchema>;

/** Quem transmite → quem controla (pelo canal de dados). */
export const controlStatusSchema = z.strictObject({
  t: z.literal('st'),
  /** O dono mexeu no próprio mouse/teclado: controle pausado por 1,5 s. */
  paused: z.boolean(),
});
export type ControlStatus = z.infer<typeof controlStatusSchema>;

export const controlEndReasonSchema = z.enum([
  /** O dono clicou em "Retomar". */
  'owner',
  /** O dono apertou o atalho de emergência (Ctrl+Shift+Pause). */
  'emergency',
  /** Quem controlava clicou em "Soltar". */
  'controller',
  /** A transmissão parou ou trocou de tela/janela. */
  'share-ended',
  /** Alguém caiu, saiu ou parou de assistir. */
  'disconnected',
]);
export type ControlEndReason = z.infer<typeof controlEndReasonSchema>;

/** Mensagens de controle repassadas pela sala (entram em `signalDataSchema`). */
export const controlSignalSchemas = [
  z.strictObject({
    kind: z.literal('ctl-request'),
    mouse: z.boolean(),
    keyboard: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('ctl-answer'),
    accept: z.boolean(),
    mouse: z.boolean(),
    keyboard: z.boolean(),
    /** Recusa automática: já tem alguém controlando / pedido pendente. */
    busy: z.boolean().optional(),
    /** Recusa automática: não está transmitindo a tela inteira. */
    notScreen: z.boolean().optional(),
  }),
  z.strictObject({ kind: z.literal('ctl-end'), reason: controlEndReasonSchema }),
] as const;

/** Estado do controle no PC de quem transmite (processo principal → interface). */
export const controlStateSchema = z.strictObject({
  active: z.boolean(),
  controllerId: z.string().max(64).nullable(),
  name: z.string().max(64),
  mouse: z.boolean(),
  keyboard: z.boolean(),
  paused: z.boolean(),
  /** Por que acabou (só quando `active` = false depois de um controle). */
  reason: controlEndReasonSchema.optional(),
});
export type ControlState = z.infer<typeof controlStateSchema>;
