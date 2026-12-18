import { z } from 'zod';
import { cardSchema } from './cards.js';
import {
  APP_EXE_MAX,
  AVATAR_MAX_BYTES,
  CHAT_FILE_MAX_BYTES,
  CHAT_FILE_NAME_MAX,
  CHAT_FILES_PER_MESSAGE,
  CHAT_HISTORY_MAX,
  MAX_AUDIO_APPS,
  MAX_ROOM_PARTICIPANTS,
  MY_PHOTOS_MAX,
  PCM_CHUNK_BYTES,
} from './constants.js';
import { chatFileSchema, chatMessageSchema, chatTextSchema, emojiSchema } from './chat.js';
import {
  CONTROL_MAX_BATCH,
  controlEndReasonSchema,
  controlInputSchema,
  controlStateSchema,
} from './control.js';
import {
  avatarCropSchema,
  displayNameSchema,
  idSchema,
  micStateSchema,
  roomNameSchema,
  shareLabelSchema,
  signalDataSchema,
} from './signaling.js';

/**
 * Lista FECHADA de operações que a interface (renderer) pode pedir ao processo principal.
 * Qualquer canal fora desta lista é recusado. Cada pedido é validado no processo principal.
 */

export const appInfoSchema = z.strictObject({
  name: z.string(),
  version: z.string(),
  protocolVersion: z.number(),
  electron: z.string(),
  chrome: z.string(),
  node: z.string(),
  platform: z.string(),
  arch: z.string(),
  profile: z.string(),
  /** Instalado pelo instalador (tem o desinstalador ao lado): mostra o botão "Desinstalar". */
  canUninstall: z.boolean(),
});
export type AppInfo = z.infer<typeof appInfoSchema>;

export const rendererErrorSchema = z.strictObject({
  message: z.string().max(2_000),
  stack: z.string().max(10_000).optional(),
  source: z.enum(['window.onerror', 'unhandledrejection', 'react']),
});
export type RendererError = z.infer<typeof rendererErrorSchema>;

// ── Etapa 3: configurações e salas ───────────────────────────────────────────

/** Ajustes de som (Etapa 5). Campos com padrão: arquivos antigos continuam valendo. */
export const audioSettingsSchema = z.strictObject({
  /** Microfone escolhido (id do dispositivo) ou null = o padrão do Windows. */
  micDeviceId: z.string().max(300).nullable().default(null),
  /** A partir de quantos dB a voz conta como fala (detecção de voz). */
  micSensitivity: z.number().min(-90).max(-10).default(-50),
  /** Tirar chiado e igualar volume do microfone (D-112: desligado no início). */
  noiseReduction: z.boolean().default(false),
  /** Sons do programa (D-105). */
  uiSounds: z.boolean().default(true),
  uiVolume: z.number().min(0).max(1).default(0.5),
  /** Memória da lista de som: "chrome.exe" → mandar (true) ou não (false). */
  appAudio: z.record(z.string().max(APP_EXE_MAX), z.boolean()).default({}),
});
export type AudioSettings = z.infer<typeof audioSettingsSchema>;

/** Minha foto de perfil guardada (0.4.8). */
export const storedAvatarSchema = z.strictObject({
  hash: z.string().regex(/^[a-f0-9]{32}$/),
  ext: z.enum(['png', 'jpg', 'webp', 'gif']),
  crop: avatarCropSchema,
});
export type StoredAvatar = z.infer<typeof storedAvatarSchema>;

/** Foto pronta para mostrar: endereço local (já baixada) + recorte. */
export const avatarViewSchema = z.strictObject({
  src: z.string().max(200),
  crop: avatarCropSchema,
  gif: z.boolean(),
});
export type AvatarView = z.infer<typeof avatarViewSchema>;

export const settingsSchema = z.strictObject({
  /** null = primeira vez (a interface pede o nome). */
  displayName: displayNameSchema.nullable(),
  avatar: storedAvatarSchema.nullable().default(null),
  audio: audioSettingsSchema.default(() => audioSettingsSchema.parse({})),
  /** 0.5.0: "Minhas fotos" — fotos/GIFs guardados para trocar rápido (com o recorte de cada). */
  myPhotos: z.array(storedAvatarSchema).max(MY_PHOTOS_MAX).default([]),
  /** 0.5.0: nome das salas que eu abro (null = "Sala do <nome>"). */
  roomName: roomNameSchema.nullable().default(null),
});
export type Settings = z.infer<typeof settingsSchema>;

/** O que a interface pode mudar nos ajustes de som (a memória dos apps vai por outro canal). */
export const audioSettingsPatchSchema = z
  .strictObject({
    micDeviceId: z.string().max(300).nullable(),
    micSensitivity: z.number().min(-90).max(-10),
    noiseReduction: z.boolean(),
    uiSounds: z.boolean(),
    uiVolume: z.number().min(0).max(1),
  })
  .partial();
export type AudioSettingsPatch = z.infer<typeof audioSettingsPatchSchema>;

/** Um aplicativo na lista "Som do computador" (estilo OBS). */
export const audioAppSchema = z.strictObject({
  /** Nome do programa em minúsculas ("chrome.exe"): chave da memória. */
  exe: z.string().min(1).max(APP_EXE_MAX),
  /** Nome para mostrar ("chrome"). */
  name: z.string().min(1).max(APP_EXE_MAX),
  /** Está mandando para quem assiste. */
  sending: z.boolean(),
  /** Tocando algo agora. */
  playing: z.boolean(),
  /** Programa de voz (Discord etc.): começa bloqueado para não dar eco. */
  voiceApp: z.boolean(),
  /** Nome bonito das propriedades do programa ("Google Chrome"); vazio se não houver. */
  label: z.string().max(APP_EXE_MAX).default(''),
  /** Volume agora, de 0 a 1 (para a barrinha que pula). */
  level: z.number().min(0).max(1).default(0),
  /** Ícone do programa (data:image/png;base64), vazio se não houver. */
  icon: z.string().max(40_000).default(''),
});
export type AudioApp = z.infer<typeof audioAppSchema>;

/** Situação do som do computador (enquanto a pessoa transmite a tela ou olha a mesa de som). */
export const audioAppsStateSchema = z.strictObject({
  /** false = este computador não consegue separar o som por aplicativo. */
  available: z.boolean(),
  /** Mandar som junto com a tela (botão liga/desliga). */
  enabled: z.boolean(),
  /** Capturando agora (transmitindo com som ligado). */
  active: z.boolean(),
  apps: z.array(audioAppSchema).max(MAX_AUDIO_APPS),
  /** Explicação curta quando algo não funciona. */
  problem: z.string().max(200).nullable(),
});
export type AudioAppsState = z.infer<typeof audioAppsStateSchema>;

export const discoveredRoomSchema = z.strictObject({
  /** Chave da sala na lista (id do anúncio, ou "manual"). */
  key: z.string().max(80),
  name: roomNameSchema,
  ownerName: displayNameSchema,
  count: z.number().int().min(0),
  max: z.number().int().positive(),
  host: z.string().max(64),
  port: z.number().int(),
  /** A própria sala de quem está vendo. */
  mine: z.boolean(),
});
export type DiscoveredRoom = z.infer<typeof discoveredRoomSchema>;

/** Alguém com o Trickster aberto na rede do Radmin (aba Rede). */
export const networkPersonSchema = z.strictObject({
  id: z.string().max(80),
  name: displayNameSchema,
  /** Sala onde a pessoa está, ou null (no Início). */
  roomName: roomNameSchema.nullable(),
  /** Sou eu. */
  me: z.boolean(),
  avatar: avatarViewSchema.nullable(),
  /** 0.4.10: versão do app (null = antiga demais para dizer). */
  version: z.string().max(20).nullable().default(null),
  /** Está com versão mais velha que a minha. */
  outdated: z.boolean().default(false),
});
export type NetworkPerson = z.infer<typeof networkPersonSchema>;

export const roomMemberViewSchema = z.strictObject({
  id: idSchema,
  name: displayNameSchema,
  card: cardSchema,
  isOwner: z.boolean(),
  isMe: z.boolean(),
  connected: z.boolean(),
  sharing: z.boolean(),
  shareLabel: shareLabelSchema.optional(),
  /** v6: transmitindo a tela inteira (dá para pedir controle). */
  shareScreen: z.boolean().optional(),
  /** v6: id de quem está controlando a tela dessa pessoa. */
  controlledBy: idSchema.optional(),
  mic: micStateSchema,
  avatar: avatarViewSchema.nullable(),
  /** 0.5.0: atraso até o dono (ms) para o sinal de conexão; null = dono ou sem medida. */
  rtt: z.number().int().min(0).max(60_000).nullable().optional(),
});
export type RoomMemberView = z.infer<typeof roomMemberViewSchema>;

export const noticeSchema = z.strictObject({
  /** Número crescente: a interface mostra cada aviso uma vez. */
  id: z.number().int(),
  kind: z.enum(['info', 'error']),
  text: z.string().max(300),
});
export type Notice = z.infer<typeof noticeSchema>;

/** Tudo que a interface precisa saber sobre rede e salas, num retrato só. */
export const netSnapshotSchema = z.strictObject({
  network: z.strictObject({
    /** IP do Radmin usado pelo programa, ou null se o Radmin não foi encontrado. */
    ip: z.string().max(64).nullable(),
  }),
  discovered: z.array(discoveredRoomSchema).max(64),
  /** Quem está com o app aberto na rede (eu primeiro). */
  people: z.array(networkPersonSchema).max(64),
  mode: z.enum(['idle', 'knocking', 'owner', 'member', 'reconnecting']),
  /** Sala onde a pessoa está (dona ou participante). */
  room: z
    .strictObject({
      name: roomNameSchema,
      isOwner: z.boolean(),
      host: z.string().max(64),
      port: z.number().int(),
      members: z.array(roomMemberViewSchema).max(10),
    })
    .nullable(),
  /** Pedido para entrar que está esperando resposta (quem bateu). */
  knocking: z.strictObject({ roomName: roomNameSchema, ownerName: displayNameSchema }).nullable(),
  /** Pessoas batendo na porta da minha sala (só para o dono). */
  knocks: z.array(z.strictObject({ id: idSchema, name: displayNameSchema })).max(10),
  notice: noticeSchema.nullable(),
});
export type NetSnapshot = z.infer<typeof netSnapshotSchema>;

/** Uma tela ou janela que pode ser transmitida (para a janelinha de escolha). */
export const shareSourceSchema = z.strictObject({
  id: z.string().max(200),
  name: z.string().max(300),
  kind: z.enum(['screen', 'window']),
  /** Miniatura em data:image/png;base64 (vazia se não houver). */
  thumbnail: z.string().max(600_000),
  /** 0.5.5: janela minimizada (a miniatura é o ícone do programa; abre atrás ao transmitir). */
  minimized: z.boolean().optional(),
});
export type ShareSource = z.infer<typeof shareSourceSchema>;

const okSchema = z.strictObject({ ok: z.boolean(), message: z.string().max(300).optional() });
export type ActionResult = z.infer<typeof okSchema>;

/** 0.5.0: novidades do chat empurradas para a interface. */
export const chatEventSchema = z.discriminatedUnion('kind', [
  /** Começa do zero (entrou na sala, voltou de uma queda, saiu: lista vazia). */
  z.strictObject({
    kind: z.literal('reset'),
    messages: z.array(chatMessageSchema).max(CHAT_HISTORY_MAX),
  }),
  /** Mais mensagens do histórico (chegam em pedaços depois do reset). */
  z.strictObject({ kind: z.literal('more'), messages: z.array(chatMessageSchema).max(100) }),
  z.strictObject({
    kind: z.literal('upsert'),
    message: chatMessageSchema,
    cid: idSchema.optional(),
  }),
  z.strictObject({ kind: z.literal('typing'), from: idSchema }),
  z.strictObject({
    kind: z.literal('error'),
    cid: idSchema.optional(),
    message: z.string().max(300),
  }),
]);
export type ChatEvent = z.infer<typeof chatEventSchema>;

const fileNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(CHAT_FILE_NAME_MAX)
  .regex(/^[^\p{Cc}\\/:*?"<>|]+$/u, 'Nome de arquivo inválido');

/** Botão "Atualizar" (0.4.10). */
export const updateStateSchema = z.strictObject({
  current: z.string().max(20),
  /** Versão estável mais nova no GitHub. */
  available: z
    .strictObject({
      version: z.string().max(20),
      from: z.string().max(40),
      size: z.number().int().min(0),
    })
    .nullable(),
  phase: z.enum(['idle', 'checking', 'downloading', 'verifying', 'installing', 'error']),
  progress: z.number().min(0).max(1),
  error: z.string().max(300).nullable(),
  /** Mostrar a telinha de novidades desta versão (null = não). */
  notes: z.string().max(20).nullable(),
});
export type UpdateState = z.infer<typeof updateStateSchema>;

export const ipcContract = {
  'app:get-info': { request: z.undefined(), response: appInfoSchema },
  'log:renderer-error': { request: rendererErrorSchema, response: z.undefined() },
  /** Registro de diagnóstico da interface (ex.: estado do vídeo) no arquivo de log. */
  'log:renderer-info': {
    request: z.strictObject({
      message: z.string().max(300),
      data: z.string().max(4_000).optional(),
    }),
    response: z.undefined(),
  },
  'settings:get': { request: z.undefined(), response: settingsSchema },
  'settings:set-name': {
    request: z.strictObject({ name: displayNameSchema }),
    response: settingsSchema,
  },
  'net:get-snapshot': { request: z.undefined(), response: netSnapshotSchema },
  /** Nova foto de perfil (bytes já reduzidos pela interface; GIF vai como está). */
  'profile:set-avatar': {
    request: z.strictObject({
      bytes: z
        .instanceof(Uint8Array)
        .refine((b) => b.byteLength > 0 && b.byteLength <= AVATAR_MAX_BYTES),
      crop: avatarCropSchema,
      /** 0.5.0: guardar também em "Minhas fotos" (caixinha marcada por padrão). */
      keep: z.boolean().optional(),
    }),
    response: settingsSchema,
  },
  /** 0.5.0: usar uma foto de "Minhas fotos" (volta com o recorte guardado). */
  'profile:use-photo': {
    request: z.strictObject({ hash: z.string().regex(/^[a-f0-9]{32}$/) }),
    response: settingsSchema,
  },
  /** 0.5.0: tirar uma foto de "Minhas fotos" (não muda a foto atual). */
  'profile:forget-photo': {
    request: z.strictObject({ hash: z.string().regex(/^[a-f0-9]{32}$/) }),
    response: settingsSchema,
  },
  /** 0.5.0: nome das salas que eu abro (null = "Sala do <nome>"). */
  'settings:set-room-name': {
    request: z.strictObject({ name: roomNameSchema.nullable() }),
    response: settingsSchema,
  },
  // ── 0.5.0: chat da sala ──
  'chat:get': {
    request: z.undefined(),
    response: z.strictObject({ messages: z.array(chatMessageSchema).max(CHAT_HISTORY_MAX) }),
  },
  'chat:send': {
    request: z.strictObject({
      cid: idSchema,
      text: chatTextSchema,
      files: z.array(idSchema).max(CHAT_FILES_PER_MESSAGE),
      mentions: z.array(idSchema).max(MAX_ROOM_PARTICIPANTS * 4),
      replyTo: idSchema.optional(),
    }),
    response: okSchema,
  },
  'chat:edit': {
    request: z.strictObject({
      id: idSchema,
      text: chatTextSchema,
      mentions: z.array(idSchema).max(MAX_ROOM_PARTICIPANTS * 4),
    }),
    response: okSchema,
  },
  'chat:delete': { request: z.strictObject({ id: idSchema }), response: okSchema },
  'chat:react': {
    request: z.strictObject({ id: idSchema, emoji: emojiSchema, on: z.boolean() }),
    response: okSchema,
  },
  'chat:typing': { request: z.undefined(), response: z.undefined() },
  /** Mandar um arquivo: começa (nome + tamanho), manda em pedaços e termina. */
  'chat:upload-begin': {
    request: z.strictObject({
      name: fileNameSchema,
      size: z.number().int().min(1).max(CHAT_FILE_MAX_BYTES),
    }),
    response: z.strictObject({
      ok: z.boolean(),
      id: idSchema.optional(),
      message: z.string().max(300).optional(),
    }),
  },
  'chat:upload-chunk': {
    request: z.strictObject({
      id: idSchema,
      bytes: z
        .instanceof(Uint8Array)
        .refine((b) => b.byteLength > 0 && b.byteLength <= 4 * 1024 * 1024),
    }),
    response: okSchema,
  },
  'chat:upload-end': {
    request: z.strictObject({ id: idSchema }),
    response: z.strictObject({
      ok: z.boolean(),
      file: chatFileSchema.optional(),
      message: z.string().max(300).optional(),
    }),
  },
  'chat:upload-cancel': { request: z.strictObject({ id: idSchema }), response: z.undefined() },
  /** Endereço local de uma imagem/vídeo do chat (baixa do PC do dono se precisar). */
  'chat:media': {
    request: z.strictObject({ id: idSchema }),
    response: z.strictObject({
      ok: z.boolean(),
      src: z.string().max(200).optional(),
      message: z.string().max(300).optional(),
    }),
  },
  /** Botão "Salvar": guarda o arquivo na pasta Downloads (nunca abre sozinho). */
  'chat:save': { request: z.strictObject({ id: idSchema }), response: okSchema },
  /** Abre um link do chat no navegador (a interface já pediu confirmação). */
  'app:open-link': {
    request: z.strictObject({ url: z.string().max(2_000) }),
    response: okSchema,
  },
  /** Só mudou o recorte. */
  'profile:set-crop': {
    request: z.strictObject({ crop: avatarCropSchema }),
    response: settingsSchema,
  },
  /** Tira a foto (volta a inicial). */
  'profile:clear-avatar': { request: z.undefined(), response: settingsSchema },
  'room:create': { request: z.undefined(), response: okSchema },
  'room:rename': { request: z.strictObject({ name: roomNameSchema }), response: okSchema },
  'room:leave': { request: z.undefined(), response: okSchema },
  'room:knock': { request: z.strictObject({ key: z.string().max(80) }), response: okSchema },
  'room:knock-address': {
    request: z.strictObject({ address: z.string().trim().min(1).max(64) }),
    response: okSchema,
  },
  'room:cancel-knock': { request: z.undefined(), response: okSchema },
  'room:answer-knock': {
    request: z.strictObject({ id: idSchema, accept: z.boolean() }),
    response: okSchema,
  },
  'share:list-sources': {
    request: z.undefined(),
    response: z.array(shareSourceSchema).max(60),
  },
  /** Escolhe a fonte que o próximo getDisplayMedia vai receber. */
  'share:choose': { request: z.strictObject({ id: z.string().max(200) }), response: okSchema },
  'share:set-state': {
    request: z.strictObject({
      sharing: z.boolean(),
      label: shareLabelSchema.optional(),
      screen: z.boolean().optional(),
      controller: idSchema.nullable().optional(),
    }),
    response: okSchema,
  },
  // ── Etapa 6: controle remoto (no PC de quem transmite) ──
  /** O dono aceitou: libera o controle para essa pessoa (o processo principal confere tudo). */
  'control:grant': {
    request: z.strictObject({
      controllerId: idSchema,
      name: displayNameSchema,
      mouse: z.boolean(),
      keyboard: z.boolean(),
    }),
    response: okSchema,
  },
  /** Acaba o controle (Retomar, Soltar do outro lado, alguém saiu…). */
  'control:end': {
    request: z.strictObject({ reason: controlEndReasonSchema }),
    response: okSchema,
  },
  /** Eventos que chegaram de quem controla (em lote). */
  'control:input': {
    request: z.strictObject({
      from: idSchema,
      events: z.array(controlInputSchema).max(CONTROL_MAX_BATCH),
    }),
    response: z.strictObject({ applied: z.number().int().min(0) }),
  },
  /** Camada da borda: mouse em cima do "Retomar" (clicável) e onde ele fica. */
  'control:overlay': {
    request: z.strictObject({
      hover: z.boolean().optional(),
      pill: z
        .strictObject({
          x: z.number().min(-10_000).max(10_000),
          y: z.number().min(-10_000).max(10_000),
          w: z.number().min(0).max(10_000),
          h: z.number().min(0).max(10_000),
        })
        .optional(),
    }),
    response: okSchema,
  },
  /** No PC de quem controla: estou controlando (bloqueia o Alt+F4 local). */
  'control:local': { request: z.strictObject({ controlling: z.boolean() }), response: okSchema },
  'rtc:send': {
    request: z.strictObject({ to: idSchema, data: signalDataSchema }),
    response: okSchema,
  },
  // ── Etapa 5: som ──
  'settings:set-audio': { request: audioSettingsPatchSchema, response: settingsSchema },
  /** Estado do meu microfone, mostrado para a sala. */
  'room:set-mic': { request: z.strictObject({ mic: micStateSchema }), response: okSchema },
  /** Liga/desliga o som do computador junto com a tela. */
  'audio:set-enabled': {
    request: z.strictObject({ enabled: z.boolean() }),
    response: audioAppsStateSchema,
  },
  /** Marca/desmarca um aplicativo na lista (fica lembrado). */
  'audio:set-app': {
    request: z.strictObject({ exe: z.string().min(1).max(APP_EXE_MAX), send: z.boolean() }),
    response: audioAppsStateSchema,
  },
  'audio:get-state': { request: z.undefined(), response: audioAppsStateSchema },
  /** Mesa de som aberta (janela "Começar a transmitir" ou aba Som): lista os programas sem capturar. */
  'audio:set-preview': {
    request: z.strictObject({ on: z.boolean() }),
    response: audioAppsStateSchema,
  },
  /** Fecha o programa e roda o desinstalador (apaga tudo do programa). Etapa 5-Desinstalar. */
  'app:uninstall': { request: z.undefined(), response: okSchema },
  /** Dono tira alguém da sala; para voltar, a pessoa precisa bater na porta (D-126). */
  'room:remove-member': { request: z.strictObject({ id: idSchema }), response: okSchema },
  /** Pisca o ícone na barra de tarefas se a janela não estiver na frente (D-129). */
  'app:attention': { request: z.undefined(), response: z.undefined() },
  // ── 0.4.9: janela flutuante (só agem se ela estiver aberta) ──
  /** Arrasta a janela flutuante (diferença em pixels de tela desde o último movimento). */
  'float:move-by': {
    request: z.strictObject({
      dx: z.number().int().min(-20_000).max(20_000),
      dy: z.number().int().min(-20_000).max(20_000),
    }),
    response: z.undefined(),
  },
  /** Muda o tamanho pelo cantinho (a altura acompanha o formato da tela). */
  'float:resize-by': {
    request: z.strictObject({ dx: z.number().int().min(-20_000).max(20_000) }),
    response: z.undefined(),
  },
  /** Transparência da janela flutuante (40% a 100%). */
  'float:set-opacity': {
    request: z.strictObject({ value: z.number().min(0.4).max(1) }),
    response: z.undefined(),
  },
  /** Formato da imagem (largura ÷ altura), para a janela não esticar. */
  // ── 0.4.10: atualização pelo PC do dono do projeto ──
  'update:get-state': { request: z.undefined(), response: updateStateSchema },
  /** "Atualizar agora": baixa, confere o carimbo, instala e reabre. */
  'update:start': { request: z.undefined(), response: updateStateSchema },
  'update:check': { request: z.undefined(), response: updateStateSchema },
  /** Fechou a telinha de novidades. */
  'update:notes-seen': { request: z.undefined(), response: updateStateSchema },
  'float:set-aspect': {
    request: z.strictObject({ ratio: z.number().min(0.2).max(5) }),
    response: z.undefined(),
  },
} as const;

/**
 * Eventos que o processo principal EMPURRA para a interface (lista fechada).
 * O processo principal valida antes de enviar.
 */
export const ipcEvents = {
  'net:snapshot': netSnapshotSchema,
  'rtc:signal': z.strictObject({ from: idSchema, data: signalDataSchema }),
  'update:state': updateStateSchema,
  'chat:event': chatEventSchema,
  /** Etapa 6: estado do controle remoto da minha tela. */
  'control:state': controlStateSchema,
  /** Etapa 6: onde está o mouse de quem controla (0–1 na tela), para a setinha com o nome. */
  'control:cursor': z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  /** 0.5.5: a janela que estou transmitindo foi minimizada (imagem parada) ou voltou. */
  'share:window-state': z.strictObject({
    minimized: z.boolean(),
    name: z.string().max(300),
  }),
  'audio:apps': audioAppsStateSchema,
  /** Som do computador capturado (PCM 48 kHz estéreo 16 bits, pedaços de 20 ms). */
  'audio:pcm': z
    .instanceof(Uint8Array)
    .refine(
      (b) => b.byteLength > 0 && b.byteLength <= PCM_CHUNK_BYTES * 4 && b.byteLength % 4 === 0,
    ),
} as const;
export type IpcEventName = keyof typeof ipcEvents;
export type IpcEventPayload<E extends IpcEventName> = z.infer<(typeof ipcEvents)[E]>;

export type IpcChannel = keyof typeof ipcContract;
export type IpcRequest<C extends IpcChannel> = z.infer<(typeof ipcContract)[C]['request']>;
export type IpcResponse<C extends IpcChannel> = z.infer<(typeof ipcContract)[C]['response']>;

export const IPC_CHANNELS = Object.keys(ipcContract) as IpcChannel[];

export function isIpcChannel(value: string): value is IpcChannel {
  return Object.hasOwn(ipcContract, value);
}

/** Resposta padronizada de um pedido IPC (erros nunca vazam como exceção crua). */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string };
