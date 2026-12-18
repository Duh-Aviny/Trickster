/**
 * Constantes do projeto que vêm de decisões registradas em docs/DECISIONS.md.
 * Mantê-las num lugar só evita valores diferentes espalhados pelo código.
 */

/** Versão do protocolo entre apps. Versões diferentes não se conectam (D-020). */
export const PROTOCOL_VERSION = 6;

export const APP_DISPLAY_NAME = 'Trickster';

/** Máximo de pessoas por sala (D-017). */
export const MAX_ROOM_PARTICIPANTS = 5;

/** Tempo de espera por reconexão antes de remover alguém da sala (D-048). */
export const RECONNECT_WINDOW_MS = 15_000;

/** Pausa do controle remoto quando o dono usa o próprio mouse/teclado (D-037). */
export const OWNER_PRIORITY_PAUSE_MS = 1_500;

/** Tamanho máximo de uma mensagem de sinalização (proteção contra abuso). */
export const MAX_SIGNALING_MESSAGE_BYTES = 64 * 1024;

/** Limites do nome de exibição. */
export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 32;

// ── Etapa 3: salas na rede ───────────────────────────────────────────────────

/** Porta do servidor de sala (TCP/WebSocket). Se estiver ocupada, outra é escolhida. */
export const ROOM_SERVER_PORT = 47_800;

/** Porta dos anúncios de sala na rede do Radmin (UDP). */
export const DISCOVERY_PORT = 47_801;

/** Grupo multicast dos anúncios (mesma ideia que o Minecraft usa para achar mundos). */
export const DISCOVERY_MULTICAST_GROUP = '239.255.47.80';

/** De quanto em quanto tempo uma sala avisa que existe. */
export const ANNOUNCE_INTERVAL_MS = 2_000;

/** Sala some da lista se ficar este tempo sem aviso. */
export const ROOM_EXPIRY_MS = 7_000;

/** Tamanho máximo de um anúncio UDP. */
export const MAX_ANNOUNCE_BYTES = 1_024;

/** "Bater na porta" sem resposta é recusado sozinho depois disto (decisão da Etapa 3). */
export const KNOCK_TIMEOUT_MS = 60_000;

/** Limites do nome da sala. */
export const ROOM_NAME_MIN = 1;
export const ROOM_NAME_MAX = 40;

// ── Etapa 4: compartilhamento de tela ────────────────────────────────────────

/** Tamanho máximo de uma descrição de sessão WebRTC (SDP) repassada pela sala. */
export const MAX_SDP_LENGTH = 32_000;

/** Nome do que está sendo transmitido ("Tela 1", nome da janela…). */
export const SHARE_LABEL_MAX = 80;

// ── Etapa 5: som ─────────────────────────────────────────────────────────────

/** Nome de um aplicativo na lista de som ("chrome.exe"). */
export const APP_EXE_MAX = 120;

/** Quantos aplicativos aparecem na lista de som. */
export const MAX_AUDIO_APPS = 40;

/** Pedaço de som do computador enviado à interface: 20 ms, 48 kHz, estéreo, 16 bits. */
export const PCM_CHUNK_BYTES = 3_840;

// ── Etapa 5.8: perfil com foto ───────────────────────────────────────────────

/** Porta do "balcãozinho" que entrega a foto de perfil para quem pedir (HTTP, só Radmin). */
export const PROFILE_PORT = 47_802;

/** Tamanho máximo da foto/GIF de perfil (usuário: "limite alto, cabe bons GIFs"). */
export const AVATAR_MAX_BYTES = 15 * 1024 * 1024;

/** Fotos paradas são reduzidas para no máximo este lado (pixels). GIF vai como está. */
export const AVATAR_STATIC_MAX_SIDE = 512;

// ── 0.5.0 (Etapa 5.14): Minhas fotos, nome da sala e chat ────────────────────

/** Quantas fotos/GIFs cabem em "Minhas fotos" (pedido do Beto: 12, dá para aumentar). */
export const MY_PHOTOS_MAX = 12;

/** Tamanho máximo de uma mensagem de texto do chat (caracteres). */
export const CHAT_TEXT_MAX = 4_000;

/** Quantas mensagens a sala guarda (passando disso, as mais antigas saem). */
export const CHAT_HISTORY_MAX = 1_000;

/** Arquivos por mensagem. */
export const CHAT_FILES_PER_MESSAGE = 10;

/** Tamanho máximo de um arquivo no chat. */
export const CHAT_FILE_MAX_BYTES = 100 * 1024 * 1024;

/** Total de arquivos guardados pela sala (no PC do dono, até a sala fechar). */
export const CHAT_ROOM_FILES_MAX_BYTES = 1024 * 1024 * 1024;

/** Nome de arquivo no chat. */
export const CHAT_FILE_NAME_MAX = 200;

/** Reações diferentes numa mensagem. */
export const CHAT_REACTIONS_MAX = 20;

/** Pedaço do texto citado numa resposta. */
export const CHAT_QUOTE_MAX = 140;

/**
 * Programas e scripts não podem ser mandados no chat (D-190): mesmo entre amigos, um arquivo
 * com vírus mandado sem querer abriria com dois cliques. Compactado em ZIP passa (não roda
 * sozinho). Conferido pelo nome e, no PC do dono, também pelo conteúdo (cabeçalho "MZ").
 */
export const CHAT_BLOCKED_EXTENSIONS: readonly string[] = [
  'exe',
  'msi',
  'msix',
  'msp',
  'appx',
  'appxbundle',
  'bat',
  'cmd',
  'com',
  'scr',
  'pif',
  'cpl',
  'ps1',
  'psm1',
  'psd1',
  'vbs',
  'vbe',
  'js',
  'jse',
  'wsf',
  'wsh',
  'hta',
  'lnk',
  'reg',
  'inf',
  'jar',
  'dll',
  'sys',
  'drv',
  'ocx',
  'gadget',
  'application',
  'msc',
  'scf',
  'url',
  'iso',
  'img',
  'vhd',
  'vhdx',
  'sh',
  'apk',
];

/** O nome termina num tipo bloqueado (programa ou script)? */
export function isBlockedFileName(name: string): boolean {
  const clean = name
    .trim()
    .replace(/[.\s]+$/, '')
    .toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return false;
  return CHAT_BLOCKED_EXTENSIONS.includes(clean.slice(dot + 1));
}

/** Sinal de conexão (0.5.0): 3 = bom (< 80 ms), 2 = médio (< 200 ms), 1 = ruim. */
export function rttLevel(rtt: number): 1 | 2 | 3 {
  return rtt < 80 ? 3 : rtt < 200 ? 2 : 1;
}
