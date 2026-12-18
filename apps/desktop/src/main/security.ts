/**
 * Regras de segurança do Electron (docs/SECURITY.md §5).
 * Funções puras aqui para poderem ser testadas sem abrir janelas.
 */

/** Esquema próprio usado para servir a interface em produção (em vez de file://). */
export const APP_SCHEME = 'app';
export const APP_HOST = 'twisted-fate';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/** Política de conteúdo (CSP) da interface. */
export function buildCsp(mode: 'production' | 'development', devServerUrl?: string): string {
  const prod: Record<string, string> = {
    'default-src': "'none'",
    'script-src': "'self'",
    'style-src': "'self'",
    // 0.4.8: fotos de perfil vêm de app://twisted-fate/avatar/... (também no modo dev).
    'img-src': `'self' ${APP_ORIGIN} data: blob:`,
    'font-src': "'self'",
    'connect-src': "'self'",
    // 0.5.0: vídeos do chat vêm de app://twisted-fate/chat/<id>.
    'media-src': `'self' ${APP_ORIGIN} blob: mediastream:`,
    'worker-src': "'self' blob:",
    'base-uri': "'none'",
    'form-action': "'none'",
    'frame-ancestors': "'none'",
    'object-src': "'none'",
  };
  if (mode === 'development') {
    const dev = devServerUrl ? new URL(devServerUrl) : null;
    const wsOrigin = dev ? `ws://${dev.host}` : '';
    // O servidor de desenvolvimento do Vite injeta scripts e estilos inline (só no modo dev).
    prod['script-src'] = "'self' 'unsafe-inline'";
    prod['style-src'] = "'self' 'unsafe-inline'";
    prod['connect-src'] = `'self' ${wsOrigin}`.trim();
  }
  return Object.entries(prod)
    .map(([k, v]) => `${k} ${v}`)
    .join('; ');
}

/** A interface só pode navegar para a própria origem. Qualquer outro destino é bloqueado. */
export function isAllowedNavigation(targetUrl: string, devServerUrl?: string): boolean {
  let target: URL;
  try {
    target = new URL(targetUrl);
  } catch {
    return false;
  }
  if (target.protocol === `${APP_SCHEME}:` && target.host === APP_HOST) return true;
  if (devServerUrl) {
    const dev = new URL(devServerUrl);
    if (target.origin === dev.origin) return true;
  }
  return false;
}

/**
 * Permissões que a interface pode pedir.
 * Etapa 4: capturar a tela (só depois de a pessoa escolher a fonte na nossa janelinha —
 * o processo principal entrega exatamente a fonte escolhida) e tela cheia do vídeo.
 * Etapa 5: microfone ("media" só com áudio — câmera continua proibida).
 */
export const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set<string>([
  'display-capture',
  'fullscreen',
]);

export function isPermissionAllowed(permission: string, mediaTypes?: readonly string[]): boolean {
  if (permission === 'media') {
    // Só microfone: qualquer pedido que inclua vídeo (câmera) é recusado.
    return (
      Array.isArray(mediaTypes) && mediaTypes.length > 0 && mediaTypes.every((t) => t === 'audio')
    );
  }
  return ALLOWED_PERMISSIONS.has(permission);
}

/**
 * Consultas de permissão ("tenho permissão?"), que não ligam nada.
 * Além das permitidas acima, responde SIM para "media": o motor de vídeo (Chromium) só
 * oferece os endereços de TODAS as placas de rede — inclusive a do Radmin — quando essa
 * consulta diz sim; sem isso, oferece só a rede de casa e o vídeo entre as casas não conecta
 * (tela preta da 0.3.0/0.3.1, D-098). Pedidos de verdade passam por isPermissionAllowed
 * (microfone sim, câmera não).
 */
export function isPermissionCheckAllowed(permission: string): boolean {
  return ALLOWED_PERMISSIONS.has(permission) || permission === 'media';
}

/**
 * Resolve um caminho pedido no esquema app:// para um arquivo dentro da pasta da interface,
 * recusando qualquer tentativa de sair dela (../, caminhos absolutos, barras invertidas).
 * Retorna o caminho relativo seguro ou null.
 */
export function safeRendererPath(requestUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  if (url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) return null;
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (path === '/' || path === '') path = '/index.html';
  if (path.includes('\\') || path.includes('\0')) return null;
  const parts = path.split('/').filter(Boolean);
  if (parts.some((p) => p === '..' || p === '.')) return null;
  if (parts.length === 0) return null;
  return parts.join('/');
}
