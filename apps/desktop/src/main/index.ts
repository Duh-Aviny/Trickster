import { mkdirSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  Menu,
  desktopCapturer,
  ipcMain,
  net,
  protocol,
  screen,
  session,
  shell,
  type DesktopCapturerSource,
} from 'electron';
import {
  APP_DISPLAY_NAME,
  PROTOCOL_VERSION,
  ipcEvents,
  type AppInfo,
  type IpcEventName,
  type IpcEventPayload,
} from '@tf/protocol';
import { AppAudioEngine } from './audio/engine';
import { fakeSoundSource, nativeSoundSource, tfAudioPath } from './audio/native';
import { CaptureChooser, chooseMessage } from './capture';
import { FakeWindows, hwndOfSourceId, loadWindowsApi, type WindowsApi } from './win-windows';
import { ControlHost, FakeInput, type InputBackend, type PhysRect } from './control/host';
import { HookWatcher, loadWinInput } from './control/win-input';
import { registerIpcHandlers } from './ipc';
import { createFileLogger } from './logger';
import { devNetworkOverrides } from './net/dev-overrides';
import { detectRadmin } from './net/radmin';
import { chatMediaSrc, RoomService } from './net/room-service';
import { ChatFileError, ChatUploads } from './chat/files';
import { safeExternalUrl, serveLocalFile } from './chat/serve';
import { SettingsStore } from './net/settings';
import { requestAttention, setSharingBadge } from './taskbar';
import { canUninstall, launchUninstaller } from './uninstall';
import { DEFAULT_PROFILE, parseProfileArg } from './profile';
import { AVATAR_MIME, AvatarStore } from './profile/avatars';
import {
  APP_ORIGIN,
  APP_SCHEME,
  buildCsp,
  isAllowedNavigation,
  isPermissionAllowed,
  isPermissionCheckAllowed,
  safeRendererPath,
} from './security';
import { FloatWindowManager, isFloatRequest } from './float-window';
import { isSeparateRequest, SeparateWindowManager } from './separate-window';
import { decideNotes, Updater } from './update/updater';

// ── Perfil e pasta de dados (antes de tudo) ───────────────────────────────────
const testRoot = !app.isPackaged && process.env['TF_TEST_ROOT'];
if (testRoot) {
  for (const name of ['appData', 'downloads', 'userData'] as const) {
    const path = join(testRoot, name);
    mkdirSync(path, { recursive: true });
    app.setPath(name, path);
  }
}
const profile = parseProfileArg(process.argv);
if (profile !== DEFAULT_PROFILE) {
  const profileDir = join(app.getPath('appData'), APP_DISPLAY_NAME, 'perfis', profile);
  mkdirSync(profileDir, { recursive: true });
  app.setPath('userData', profileDir);
}

if (testRoot) app.setPath('sessionData', app.getPath('userData'));
// Uma cópia só por perfil (D-121): abrir de novo só traz a janela que já existe.
// A trava fica na pasta de dados do perfil, então os perfis de teste continuam separados.
const isFirstCopy = app.requestSingleInstanceLock();
if (!isFirstCopy) app.exit(0);

const log = createFileLogger(join(app.getPath('userData'), 'logs'), !app.isPackaged);
const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'));
let mainWindow: BrowserWindow | null = null;

// 0.4.9: janela flutuante da transmissão (lugar e tamanho guardados neste arquivo).
const toArea = (d: Electron.Display) => ({ id: d.id, workArea: d.workArea });
const floats = new FloatWindowManager(
  join(app.getPath('userData'), 'janela-flutuante.json'),
  {
    displays: () => screen.getAllDisplays().map(toArea),
    primary: () => toArea(screen.getPrimaryDisplay()),
    main: () => mainWindow,
    throttle: () => updateThrottle(),
  },
  log,
);
// 0.5.3: Telas separadas (janelas comuns do Windows, encaixe nativo).
const separates = new SeparateWindowManager(
  join(app.getPath('userData'), 'tela-separada.json'),
  {
    displays: () => screen.getAllDisplays().map(toArea),
    primary: () => toArea(screen.getPrimaryDisplay()),
    main: () => mainWindow,
    throttle: () => updateThrottle(),
    titleBar: { color: '#0a0709', symbolColor: '#f6d58b', height: 28 },
    ...(existsSync(resolve(__dirname, '../../resources/icon.png'))
      ? { icon: resolve(__dirname, '../../resources/icon.png') }
      : {}),
  },
  log,
);
/**
 * Com a flutuante ou alguma Tela separada aberta, a janela principal pode ficar minimizada sem a
 * transmissão "dormir" (o Chromium economiza páginas escondidas).
 */
function updateThrottle(): void {
  const main = mainWindow;
  if (!main || main.isDestroyed()) return;
  main.webContents.setBackgroundThrottling(
    !(floats.window || separates.count > 0 || (overlayWin && !overlayWin.isDestroyed())),
  );
}

/** Envia um evento para a interface (lista fechada + validação antes de enviar). */
function pushEvent<E extends IpcEventName>(name: E, payload: IpcEventPayload<E>): void {
  const parsed = ipcEvents[name].safeParse(payload);
  if (!parsed.success) {
    log.error('Evento fora do contrato', { name, issue: parsed.error.issues[0]?.message });
    return;
  }
  // D-120: depois que a janela fecha não há com quem falar. Perguntar pela janela destruída
  // dava erro e interrompia o fechamento do programa (salas "fantasma" da 0.4.0).
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents;
  if (wc.isDestroyed()) return;
  try {
    wc.send(name, parsed.data);
  } catch (err) {
    log.warn('Não foi possível avisar a interface', { name, err: String(err) });
  }
}

// Desenvolvimento/testes podem trocar IP e portas (nunca no programa instalado).
const dev = app.isPackaged ? null : devNetworkOverrides(process.env);
// Fotos de perfil (0.4.8): a minha e as dos amigos, guardadas na pasta de dados.
const avatars = new AvatarStore(
  join(app.getPath('userData'), 'avatars'),
  log,
  () => rooms.avatarReady(),
  // 0.5.0: a minha foto e as de "Minhas fotos" nunca saem na limpeza das fotos guardadas.
  (hash) => {
    const st = settings.get();
    return st.avatar?.hash === hash || st.myPhotos.some((p) => p.hash === hash);
  },
);
// 0.5.0: arquivos do chat sendo mandados pela interface (em pedaços).
const chatDir = join(app.getPath('userData'), 'chat');
const uploads = new ChatUploads(join(chatDir, 'enviando'));
uploads.reset();
/** Erro amigável dos arquivos do chat (os outros viram "não deu certo"). */
const chatFail = (err: unknown, fallback: string) => {
  if (!(err instanceof ChatFileError)) log.warn('[chat] erro com arquivo', String(err));
  return { ok: false, message: err instanceof ChatFileError ? err.message : fallback };
};

const rooms: RoomService = new RoomService({
  appVersion: app.getVersion(),
  log,
  avatars,
  getAvatar: () => settings.get().avatar,
  ...(!app.isPackaged && process.env['TF_PROFILE_PORT']
    ? { profilePort: Number(process.env['TF_PROFILE_PORT']) }
    : {}),
  getDisplayName: () => settings.get().displayName,
  getRoomName: () => settings.get().roomName,
  chatDir,
  onChat: (e) => pushEvent('chat:event', e),
  findNetwork: dev?.findNetwork ?? (() => detectRadmin(networkInterfaces())),
  ...(dev?.discoveryListenPort ? { discoveryListenPort: dev.discoveryListenPort } : {}),
  ...(dev?.discoveryTargets ? { discoveryTargets: dev.discoveryTargets } : {}),
  onSnapshot: (snap) => pushEvent('net:snapshot', snap),
  onSignal: (from, data) => {
    // Etapa 6: o processo principal anota os pedidos de controle que chegaram pela sala
    // (só quem pediu pode ser liberado).
    if (data.kind === 'ctl-request') controlHost.noteRequest(from);
    else if (data.kind === 'ctl-end' && data.reason === 'controller') {
      controlHost.dropRequest(from);
      if (controlHost.state().controllerId === from) controlHost.end('controller');
    }
    pushEvent('rtc:signal', { from, data });
  },
});

const updater: Updater = new Updater({
  currentVersion: app.getVersion(),
  dir: join(app.getPath('userData'), 'atualizacao'),
  log,
  onState: (s) => pushEvent('update:state', s),
  quit: () => app.quit(),
  showNotes: decideNotes(join(app.getPath('userData'), 'versao-vista.json'), app.getVersion(), {
    updatedFlag: process.argv.includes('--atualizado'),
    existingUser: settings.get().displayName !== null,
  }),
  dryRun: !app.isPackaged,
  offline: !!testRoot,
});
const scanUpdates = () => void updater.check();

// Som do computador por programa (Etapa 5). O "som de mentira" só existe em testes.
const soundSource =
  !app.isPackaged && process.env['TF_FAKE_APP_AUDIO'] === '1'
    ? fakeSoundSource()
    : nativeSoundSource(tfAudioPath(app.isPackaged, process.resourcesPath, app.getAppPath()), log);
const appAudio = new AppAudioEngine({
  ...soundSource,
  ownPids: () => new Set([process.pid, ...app.getAppMetrics().map((m) => m.pid)]),
  getPrefs: () => settings.get().audio.appAudio,
  setPref: (exe, send) => {
    settings.setAppAudio(exe, send);
  },
  onState: (state) => pushEvent('audio:apps', state),
  // Pedaços novos (Buffer.from), nunca memória compartilhada.
  onPcm: (chunk) => pushEvent('audio:pcm', chunk as Uint8Array<ArrayBuffer>),
  // Ícone de verdade do programa (o Windows entrega); 48 px para ficar nítido com zoom.
  getIcon: async (path) => {
    if (!path) return '';
    const img = await app.getFileIcon(path, { size: 'large' });
    return img.isEmpty() ? '' : img.toDataURL();
  },
  log,
});

// 0.5.5: janelas do Windows (com as minimizadas). Testes: TF_FAKE_WINDOWS=1 finge minimizadas.
const fakeWindows =
  !app.isPackaged && process.env.TF_FAKE_WINDOWS === '1' ? new FakeWindows() : null;
const windowsApi = (): WindowsApi | null => fakeWindows ?? loadWindowsApi(log);
let fakeAllWindows: DesktopCapturerSource[] = [];
// Sem gerenciador de janelas (xvfb) o capturador não lista janelas: os testes ganham uma janela
// "virtual" que, na hora de capturar, é a tela 1.
const FAKE_HWND = 4242;
let fakeScreen: DesktopCapturerSource | null = null;
if (fakeWindows) {
  (globalThis as Record<string, unknown>).__tfFakeWindows = {
    minimize: (part: string) => {
      for (const s of fakeAllWindows) {
        const h = hwndOfSourceId(s.id);
        if (h && s.name.includes(part)) fakeWindows.hide(h, s.name);
      }
      return [...fakeWindows.hidden.keys()];
    },
    unminimize: () => fakeWindows.hidden.clear(),
    restored: fakeWindows.restored,
  };
}
const iconCache = new Map<string, string>();
const nativeHandle = (w: BrowserWindow | null): number | null => {
  if (!w || w.isDestroyed()) return null;
  const buf = w.getNativeWindowHandle();
  return buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
};

const capture = new CaptureChooser({
  // Telas e janelas pedidas separadamente: se a lista de janelas falhar (acontece em alguns
  // ambientes), as telas continuam aparecendo.
  getSources: async (o) => {
    const size = o?.thumbnails === false ? { width: 0, height: 0 } : { width: 320, height: 180 };
    const opts = { thumbnailSize: size };
    const [screens, windows] = await Promise.allSettled([
      desktopCapturer.getSources({ ...opts, types: ['screen'] }),
      desktopCapturer.getSources({ ...opts, types: ['window'] }),
    ]);
    let wins = windows.status === 'fulfilled' ? windows.value : [];
    if (fakeWindows) {
      const scr = screens.status === 'fulfilled' ? screens.value[0] : undefined;
      if (wins.length === 0 && scr) {
        fakeScreen = scr;
        wins = [{ ...scr, id: `window:${FAKE_HWND}:0`, name: 'Bloco de notas (teste)' }];
      }
      fakeAllWindows = wins;
      wins = wins.filter((s) => !fakeWindows.hidden.has(hwndOfSourceId(s.id) ?? -1));
    }
    return [...(screens.status === 'fulfilled' ? screens.value : []), ...wins];
  },
  ownWindowIds: () => BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId()),
  windows: windowsApi,
  iconFor: async (exe) => {
    const hit = iconCache.get(exe);
    if (hit !== undefined) return hit;
    const img = await app.getFileIcon(exe, { size: 'large' });
    const url = img.isEmpty() ? '' : img.toDataURL();
    if (iconCache.size > 200) iconCache.clear();
    iconCache.set(exe, url);
    return url;
  },
  restore: (hwnd) => {
    const api = windowsApi();
    if (!api) return false;
    const behind = nativeHandle(mainWindow);
    const ok = api.restoreBehind(hwnd, behind);
    // Maximizada só volta ativando: traz o Trickster de volta para a frente.
    if (ok && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
      mainWindow.focus();
      api.restoreBehind(hwnd, behind);
    }
    return ok;
  },
  // Etapa 6: trocou de tela/janela no meio do controle → acaba (as coordenadas mudaram).
  onTake: () => controlHost.end('share-ended'),
});

// ── Etapa 6: controle remoto (no PC de quem transmite) ───────────────────────────
// Testes: TF_FAKE_INPUT=1 (só sem empacotar) anota as entradas em vez de executar e expõe
// globalThis.__tfFakeInput { events, physical(), emergency() }.
const fakeInput = !app.isPackaged && process.env.TF_FAKE_INPUT === '1' ? new FakeInput() : null;
let winInput: InputBackend | null | undefined;
const inputBackend = (): InputBackend | null => {
  if (fakeInput) return fakeInput;
  if (winInput === undefined) winInput = loadWinInput();
  return winInput;
};
const hooks = new HookWatcher();
let overlayWin: BrowserWindow | null = null;
/** No PC de quem CONTROLA: bloqueia o Alt+F4 local (fecharia o próprio app). */
let localControlling = false;
let lastAltF4 = 0;

/** Monitor transmitido, em pixels físicos (Windows) — onde as coordenadas 0–1 caem. */
function sharedDisplay(): Electron.Display | null {
  const id = capture.sharedScreen();
  if (id === null) return null;
  const all = screen.getAllDisplays();
  const exact = id ? all.find((d) => String(d.id) === id) : undefined;
  if (exact) return exact;
  // Sem o número do monitor só dá para ter certeza com um monitor só (nunca chuta outro).
  return !id && all.length === 1 ? (all[0] ?? null) : null;
}
function sharedScreenRect(): PhysRect | null {
  const d = sharedDisplay();
  if (!d) return null;
  const r = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}

const controlHost: ControlHost = new ControlHost({
  backend: inputBackend,
  screenRect: sharedScreenRect,
  isPresent: (id) =>
    rooms.snapshot().room?.members.some((m) => m.id === id && m.connected) ?? false,
  onState: (s) => {
    if (s.active && !hooks.running && !fakeInput) {
      const ok = hooks.start({
        physical: () => controlHost.physical(),
        emergency: () => controlHost.emergency(),
        failed: () => {
          log.warn('Controle remoto: ganchos pararam — controle encerrado');
          controlHost.end('disconnected');
        },
      });
      // Sem os ganchos não há pausa do dono nem atalho de emergência: não deixa controlar.
      if (!ok) {
        log.warn('Controle remoto: ganchos do teclado/mouse indisponíveis — controle recusado');
        setImmediate(() => controlHost.end('disconnected'));
      }
    }
    if (!s.active) {
      // Fora do aviso do gancho (o fim pode vir de dentro dele: atalho de emergência).
      setImmediate(() => {
        if (!controlHost.active) hooks.stop();
      });
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.close();
    }
    log.info('Controle remoto', { active: s.active, paused: s.paused, reason: s.reason });
    pushEvent('control:state', s);
  },
  onCursor: (x, y) => pushEvent('control:cursor', { x, y }),
});
if (fakeInput) {
  (globalThis as Record<string, unknown>).__tfFakeInput = {
    events: fakeInput.events,
    physical: () => controlHost.physical(),
    emergency: () => controlHost.emergency(),
    state: () => controlHost.state(),
  };
}

/** Camada da borda: janela transparente por cima da tela transmitida, fora da captura. */
function overlayOptions(): Electron.BrowserWindowConstructorOptions {
  const b = (sharedDisplay() ?? screen.getPrimaryDisplay()).bounds;
  return {
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: true,
    title: 'Trickster — controle',
  };
}
function attachOverlay(child: BrowserWindow): void {
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.close();
  overlayWin = child;
  child.setIgnoreMouseEvents(true, { forward: true });
  child.setAlwaysOnTop(true, 'screen-saver');
  // Windows 10 2004+: a camada some da captura (quem controla vê a tela limpa).
  child.setContentProtection(true);
  child.setBounds((sharedDisplay() ?? screen.getPrimaryDisplay()).bounds);
  child.on('closed', () => {
    if (overlayWin === child) overlayWin = null;
    controlHost.setBlocked(null);
    updateThrottle();
  });
  updateThrottle();
}

// 0.5.5: transmitindo uma janela, avisa se ela foi minimizada (os outros veem a imagem parada).
let sharedMinimized = false;
setInterval(() => {
  const shared = capture.sharedWindow();
  if (!shared) {
    sharedMinimized = false;
    return;
  }
  const api = windowsApi();
  const now = api?.isMinimized(shared.hwnd) ?? false;
  if (now === null) return;
  if (now !== sharedMinimized) {
    sharedMinimized = now;
    pushEvent('share:window-state', { minimized: now, name: shared.name });
  }
}, 1_000).unref();

// ── Erros centralizados do processo principal ─────────────────────────────────
process.on('uncaughtException', (err) => log.error('Erro não tratado (main)', err));
process.on('unhandledRejection', (reason) => log.error('Promessa rejeitada (main)', reason));

// Vídeo entre amigos: usar o IP de verdade da placa (o Radmin) nos caminhos de rede do WebRTC,
// em vez de nomes ".local" (que dependeriam de outra busca na rede).
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

// Identidade no Windows (ícone e agrupamento na barra de tarefas).
app.setAppUserModelId('com.trickster.app');

// Esquema próprio para servir a interface em produção (mais seguro que file://).
protocol.registerSchemesAsPrivileged([
  // stream: vídeos do chat tocam direto do app:// (0.5.0).
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

// ── Regras para qualquer conteúdo web criado ──────────────────────────────────
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url, devServerUrl)) {
      event.preventDefault();
      log.warn('Navegação bloqueada', { url });
    }
  });
  contents.on('will-redirect', (event, url) => {
    if (!isAllowedNavigation(url, devServerUrl)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url, frameName }) => {
    // Única exceção (0.4.9): a janela flutuante, pedida pela interface da janela principal.
    if (isFloatRequest(url, frameName) && contents === mainWindow?.webContents) {
      return { action: 'allow', overrideBrowserWindowOptions: floats.options() };
    }
    if (
      isSeparateRequest(url, frameName) &&
      contents === mainWindow?.webContents &&
      separates.canOpen(frameName)
    ) {
      return { action: 'allow', overrideBrowserWindowOptions: separates.options() };
    }
    if (
      url === 'about:blank' &&
      frameName === 'tf-ctl-overlay' &&
      contents === mainWindow?.webContents &&
      controlHost.active
    ) {
      return { action: 'allow', overrideBrowserWindowOptions: overlayOptions() };
    }
    log.warn('Abertura de janela bloqueada', { url });
    return { action: 'deny' };
  });
  contents.on('did-create-window', (child, details) => {
    if (contents === mainWindow?.webContents && isFloatRequest(details.url, details.frameName)) {
      floats.attach(child);
    } else if (
      contents === mainWindow?.webContents &&
      isSeparateRequest(details.url, details.frameName)
    ) {
      separates.attach(child, details.frameName);
    } else if (
      contents === mainWindow?.webContents &&
      details.url === 'about:blank' &&
      details.frameName === 'tf-ctl-overlay'
    ) {
      attachOverlay(child);
    } else {
      child.destroy();
    }
  });
  // Etapa 6: controlando o PC de alguém, o Alt+F4 não fecha o MEU app.
  contents.on('before-input-event', (event, input) => {
    if (localControlling && input.type === 'keyDown' && input.alt && input.code === 'F4') {
      lastAltF4 = Date.now();
      event.preventDefault();
    }
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('render-process-gone', (_e, details) => {
    log.error('Interface encerrou inesperadamente', details);
    // Sem a interface ninguém vê nem retoma: o controle acaba (e solta o que estava apertado).
    if (contents === mainWindow?.webContents) controlHost.end('disconnected');
  });
});

app.on('child-process-gone', (_e, details) => {
  if (details.reason !== 'clean-exit') log.error('Processo auxiliar encerrou', details);
});

function isTrustedSender(url: string): boolean {
  if (url.startsWith(`${APP_ORIGIN}/`)) return true;
  if (devServerUrl && url.startsWith(new URL(devServerUrl).origin)) return true;
  return false;
}

function rendererDir(): string {
  return resolve(__dirname, '../renderer');
}

function registerAppProtocol(): void {
  const root = rendererDir();
  const csp = buildCsp('production');
  protocol.handle(APP_SCHEME, async (request) => {
    // Fotos de perfil guardadas (0.4.8): app://twisted-fate/avatar/<etiqueta>.
    const av = /^app:\/\/twisted-fate\/avatar\/([a-f0-9]{32})$/.exec(request.url);
    if (av?.[1]) {
      const file = avatars.get(av[1]);
      if (!file) return new Response('Não encontrado', { status: 404 });
      return new Response(readFileSync(file.path), {
        status: 200,
        headers: {
          'Content-Type': AVATAR_MIME[file.ext],
          'Cache-Control': 'max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    // 0.5.0: imagens e vídeos do chat: app://twisted-fate/chat/<id> (com pedaços para o vídeo).
    const ch = /^app:\/\/twisted-fate\/chat\/([a-f0-9]{16})$/.exec(request.url);
    if (ch?.[1]) {
      const local = rooms.chatLocalPath(ch[1]);
      if (!local) return new Response('Não encontrado', { status: 404 });
      return serveLocalFile(local.path, local.mime, request.headers.get('range'));
    }
    const rel = safeRendererPath(request.url);
    const filePath = rel ? resolve(root, rel) : null;
    if (!filePath || !filePath.startsWith(root + sep) || !existsSync(filePath)) {
      return new Response('Não encontrado', { status: 404 });
    }
    const res = await net.fetch(pathToFileURL(filePath).toString());
    const headers = new Headers(res.headers);
    headers.set('Content-Security-Policy', csp);
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(res.body, { status: res.status, headers });
  });
}

function applySessionSecurity(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? details.mediaTypes : undefined;
    const allowed = isPermissionAllowed(permission, mediaTypes);
    if (!allowed) log.info('Permissão negada', { permission, mediaTypes });
    callback(allowed);
  });
  ses.setPermissionCheckHandler((_wc, permission) => isPermissionCheckAllowed(permission));

  // Captura de tela: entrega só a fonte que a pessoa escolheu na janelinha do app.
  ses.setDisplayMediaRequestHandler((_request, callback) => {
    const src = capture.take();
    if (!src) {
      log.warn('Captura de tela recusada: nenhuma fonte escolhida');
      callback({});
      return;
    }
    log.info('Transmissão iniciada', { kind: src.id.split(':')[0] });
    if (fakeWindows && fakeScreen && src.id === `window:${FAKE_HWND}:0`) {
      callback({ video: fakeScreen });
      return;
    }
    callback({ video: src });
  });

  if (devServerUrl) {
    const csp = buildCsp('development', devServerUrl);
    ses.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] },
      });
    });
  }
}

function appInfo(): AppInfo {
  return {
    name: APP_DISPLAY_NAME,
    version: app.getVersion(),
    protocolVersion: PROTOCOL_VERSION,
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    profile,
    canUninstall: canUninstall(app.isPackaged, process.platform, process.execPath, existsSync),
  };
}

/** A pessoa confirmou "Desinstalar": roda o desinstalador quando o programa terminar de fechar. */
let uninstallOnExit = false;

/** Último passo antes de sair (normal ou forçado). */
function finalExit(): void {
  if (uninstallOnExit) {
    try {
      launchUninstaller(process.execPath);
      log.info('Desinstalador iniciado');
    } catch (err) {
      log.error('Não foi possível iniciar o desinstalador', err);
    }
  }
  app.exit(0);
}

const TITLEBAR_COLOR = '#0a0709';
const TITLEBAR_SYMBOLS = '#f6d58b';
const TITLEBAR_HEIGHT = 28;

function createMainWindow(): BrowserWindow {
  const iconPath = resolve(__dirname, '../../resources/icon.png');
  const win = new BrowserWindow({
    width: 1200,
    height: 760,
    minWidth: 800,
    minHeight: 560,
    show: false,
    title: profile === DEFAULT_PROFILE ? APP_DISPLAY_NAME : `${APP_DISPLAY_NAME} — ${profile}`,
    backgroundColor: '#080709',
    autoHideMenuBar: true,
    // Barra de título desenhada pela interface (tema Joker); os 3 botões continuam sendo do
    // Windows (encaixe de janelas do W11 funciona), só recoloridos.
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: TITLEBAR_COLOR,
      symbolColor: TITLEBAR_SYMBOLS,
      height: TITLEBAR_HEIGHT,
    },
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  // Mantém o título definido aqui (com o nome do perfil), em vez do <title> da página.
  win.on('page-title-updated', (event) => event.preventDefault());
  win.on('close', (event) => {
    if (localControlling && Date.now() - lastAltF4 < 800) event.preventDefault();
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  // O ícone para de piscar quando a pessoa volta para o programa.
  win.on('focus', () => win.flashFrame(false));
  win.once('ready-to-show', () => win.show());
  win.webContents.on('unresponsive', () => log.warn('A janela parou de responder'));

  if (devServerUrl) void win.loadURL(devServerUrl);
  else void win.loadURL(`${APP_ORIGIN}/index.html`);

  return win;
}

// Alguém abriu o programa de novo: mostra a janela que já está aberta.
app.on('second-instance', () => {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

app
  .whenReady()
  .then(() => {
    if (!isFirstCopy) return;
    Menu.setApplicationMenu(null);
    registerAppProtocol();
    applySessionSecurity();

    registerIpcHandlers(
      ipcMain,
      {
        'app:get-info': () => appInfo(),
        'log:renderer-error': (err) => {
          log.error(`Erro na interface (${err.source}): ${err.message}`, err.stack);
          return undefined;
        },
        'log:renderer-info': ({ message, data }) => {
          log.info(`[interface] ${message}`, data);
          return undefined;
        },
        'settings:get': () => settings.get(),
        'settings:set-name': ({ name }) => {
          const next = settings.setDisplayName(name);
          log.info('Nome escolhido');
          rooms.nameChanged();
          return next;
        },
        'net:get-snapshot': () => rooms.snapshot(),
        'profile:set-avatar': ({ bytes, crop, keep }) => {
          const { hash, ext } = avatars.save(bytes);
          let next = settings.setAvatar({ hash, ext, crop });
          // 0.5.0: "Guardar também em Minhas fotos" (coleção cheia: a interface já avisou).
          if (keep) next = settings.keepPhoto({ hash, ext, crop }) ?? next;
          log.info('Foto de perfil trocada', {
            ext,
            kb: Math.round(bytes.byteLength / 1024),
            guardada: keep === true,
          });
          rooms.avatarChanged();
          return next;
        },
        'profile:set-crop': ({ crop }) => {
          const cur = settings.get().avatar;
          if (!cur) throw new Error('Escolha uma foto primeiro.');
          settings.setAvatar({ ...cur, crop });
          settings.updatePhotoCrop(cur.hash, crop);
          rooms.avatarChanged();
          return settings.get();
        },
        'profile:use-photo': ({ hash }) => {
          const photo = settings.get().myPhotos.find((p) => p.hash === hash);
          if (!photo) throw new Error('Essa foto não está em Minhas fotos.');
          if (!avatars.get(hash)) {
            settings.forgetPhoto(hash);
            throw new Error('O arquivo dessa foto sumiu do computador.');
          }
          const next = settings.setAvatar(photo);
          log.info('Foto de perfil trocada (Minhas fotos)', { ext: photo.ext });
          rooms.avatarChanged();
          return next;
        },
        'profile:forget-photo': ({ hash }) => settings.forgetPhoto(hash),
        'settings:set-room-name': ({ name }) => settings.setRoomName(name),
        'chat:get': () => ({ messages: rooms.chatHistory() }),
        'chat:send': ({ cid, text, files, mentions, replyTo }) =>
          rooms.chatAction({
            type: 'chat-send',
            cid,
            text,
            files,
            mentions,
            ...(replyTo ? { replyTo } : {}),
          }),
        'chat:edit': ({ id, text, mentions }) =>
          rooms.chatAction({ type: 'chat-edit', id, text, mentions }),
        'chat:delete': ({ id }) => rooms.chatAction({ type: 'chat-delete', id }),
        'chat:react': ({ id, emoji, on }) =>
          rooms.chatAction({ type: 'chat-react', id, emoji, on }),
        'chat:typing': () => {
          rooms.chatAction({ type: 'chat-typing' });
          return undefined;
        },
        'chat:upload-begin': ({ name, size }) => {
          try {
            if (rooms.snapshot().room === null) {
              return { ok: false, message: 'Você não está em uma sala.' };
            }
            return { ok: true, id: uploads.begin(name, size) };
          } catch (err) {
            return chatFail(err, 'Não foi possível mandar o arquivo.');
          }
        },
        'chat:upload-chunk': async ({ id, bytes }) => {
          try {
            await uploads.chunk(id, bytes);
            return { ok: true };
          } catch (err) {
            return chatFail(err, 'Não foi possível mandar o arquivo.');
          }
        },
        'chat:upload-end': async ({ id }) => {
          let path: string | null = null;
          try {
            const done = uploads.finish(id);
            path = done.path;
            const file = await rooms.chatUpload(done.path, done.name);
            return { ok: true, file };
          } catch (err) {
            return chatFail(err, 'A sala não aceitou o arquivo.');
          } finally {
            if (path) rmSync(path, { force: true });
          }
        },
        'chat:upload-cancel': ({ id }) => {
          uploads.cancel(id);
          return undefined;
        },
        'chat:media': async ({ id }) => {
          try {
            await rooms.chatMedia(id);
            return { ok: true, src: chatMediaSrc(id) };
          } catch (err) {
            return chatFail(err, 'Não foi possível carregar.');
          }
        },
        'chat:save': async ({ id }) => {
          try {
            const dest = await rooms.chatSave(id, app.getPath('downloads'));
            log.info('[chat] arquivo salvo em Downloads');
            // Mostra o arquivo na pasta (Explorer). Só no Windows: no Linux dos testes isso abriria
            // um navegador e seguraria o programa.
            if (process.platform === 'win32') shell.showItemInFolder(dest);
            return { ok: true, message: basename(dest).slice(0, 300) };
          } catch (err) {
            return chatFail(err, 'Não foi possível salvar o arquivo.');
          }
        },
        'app:open-link': async ({ url }) => {
          const safe = safeExternalUrl(url);
          if (!safe) return { ok: false, message: 'Esse link não pode ser aberto.' };
          await shell.openExternal(safe);
          return { ok: true };
        },
        'profile:clear-avatar': () => {
          const next = settings.setAvatar(null);
          log.info('Foto de perfil removida');
          rooms.avatarChanged();
          return next;
        },
        'room:create': () => rooms.createRoom(),
        'room:rename': ({ name }) => rooms.renameRoom(name),
        'room:leave': () => rooms.leave(),
        'room:knock': ({ key }) => rooms.knock(key),
        'room:knock-address': ({ address }) => rooms.knockAddress(address),
        'room:cancel-knock': () => rooms.cancelKnock(),
        'room:answer-knock': ({ id, accept }) => rooms.answerKnock(id, accept),
        'share:list-sources': () => capture.list(),
        'share:choose': async ({ id }) => {
          const r = await capture.choose(id);
          return r === 'ok' ? { ok: true } : { ok: false, message: chooseMessage(r) };
        },
        'share:set-state': ({ sharing, label, screen: whole, controller }) => {
          if (!sharing) {
            controlHost.end('share-ended');
            capture.stopShared();
          }
          void controller; // quem controla vem do porteiro, não da interface
          const res = rooms.setSharing(sharing, label, {
            screen: sharing && whole === true && sharedDisplay() !== null,
            controller: sharing ? controlHost.state().controllerId : null,
          });
          appAudio.setSharing(sharing && res.ok);
          setSharingBadge(mainWindow, sharing && res.ok);
          return res;
        },
        'rtc:send': ({ to, data }) => rooms.sendSignal(to, data),
        'control:grant': (g) => controlHost.grant(g),
        'control:end': ({ reason }) => {
          controlHost.end(reason);
          return { ok: true };
        },
        'control:input': ({ from, events }) => ({ applied: controlHost.input(from, events) }),
        'control:overlay': ({ hover, pill }) => {
          const w = overlayWin;
          if (!w || w.isDestroyed()) return { ok: false };
          if (hover !== undefined) w.setIgnoreMouseEvents(!hover, { forward: true });
          if (pill) {
            const b = w.getBounds();
            const dip = { x: b.x + pill.x, y: b.y + pill.y, width: pill.w, height: pill.h };
            const r = process.platform === 'win32' ? screen.dipToScreenRect(null, dip) : dip;
            controlHost.setBlocked({ x: r.x, y: r.y, width: r.width, height: r.height });
          }
          return { ok: true };
        },
        'control:local': ({ controlling }) => {
          localControlling = controlling;
          return { ok: true };
        },
        'settings:set-audio': (patch) => settings.setAudio(patch),
        'room:set-mic': ({ mic }) => rooms.setMic(mic),
        'room:remove-member': ({ id }) => rooms.removeMember(id),
        'app:attention': () => {
          requestAttention(mainWindow);
          return undefined;
        },
        'update:get-state': () => updater.state(),
        'update:start': () => updater.start(),
        'update:check': () => updater.check(),
        'update:notes-seen': () => updater.notesSeen(),
        'float:move-by': ({ dx, dy }) => {
          floats.moveBy(dx, dy);
          return undefined;
        },
        'float:resize-by': ({ dx }) => {
          floats.resizeBy(dx);
          return undefined;
        },
        'float:set-opacity': ({ value }) => {
          floats.setOpacity(value);
          return undefined;
        },
        'float:set-aspect': ({ ratio }) => {
          floats.setAspect(ratio);
          return undefined;
        },
        'audio:set-enabled': ({ enabled }) => appAudio.setEnabled(enabled),
        'audio:set-app': ({ exe, send }) => appAudio.setApp(exe, send),
        'audio:get-state': () => appAudio.state(),
        'audio:set-preview': ({ on }) => appAudio.setPreview(on),
        'app:uninstall': () => {
          if (!canUninstall(app.isPackaged, process.platform, process.execPath, existsSync)) {
            return { ok: false };
          }
          log.info('Desinstalar pedido pela pessoa');
          uninstallOnExit = true;
          // Fecha primeiro (avisa a sala); o desinstalador começa no fim do fechamento.
          setTimeout(() => app.quit(), 200);
          return { ok: true };
        },
      },
      isTrustedSender,
      log,
    );

    log.info(`${APP_DISPLAY_NAME} ${app.getVersion()} iniciado`, {
      profile,
      electron: process.versions.electron,
    });
    mainWindow = createMainWindow();
    void rooms.start().catch((err: unknown) => log.error('Falha ao iniciar as salas', err));
    scanUpdates();
    setInterval(scanUpdates, 2 * 60 * 60_000).unref();
  })
  .catch((err: unknown) => {
    log.error('Falha ao iniciar', err);
    app.quit();
  });

/** Tempo máximo do fechamento: depois disso o programa sai à força (nunca fica "fantasma"). */
const QUIT_DEADLINE_MS = 2_000;

// Ao fechar: avisa a sala (participantes recebem "sala fechada") antes de sair.
// À prova de falhas (D-120): um erro em qualquer passo é só anotado e o fechamento continua.
let shuttingDown = false;
app.on('before-quit', (event) => {
  if (shuttingDown) return;
  shuttingDown = true;
  event.preventDefault();
  setTimeout(() => {
    log.warn('Fechamento passou do prazo: saindo à força');
    finalExit();
  }, QUIT_DEADLINE_MS);
  try {
    controlHost.end('disconnected');
    hooks.stop();
  } catch (err) {
    log.error('Erro ao encerrar o controle remoto', err);
  }
  try {
    floats.close();
    separates.close();
  } catch (err) {
    log.error('Erro ao fechar a janela flutuante', err);
  }
  try {
    appAudio.shutdown();
  } catch (err) {
    log.error('Erro ao desligar o som do computador', err);
  }
  const timeout = new Promise((r) => setTimeout(r, 1_500));
  void Promise.race([Promise.resolve().then(() => rooms.shutdown()), timeout])
    .catch((err: unknown) => log.error('Erro ao encerrar salas', err))
    .finally(() => {
      log.info('Programa fechado');
      finalExit();
    });
});

app.on('window-all-closed', () => app.quit());
