import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { release } from 'node:os';
import { networkInterfaces } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  BrowserWindow,
  Menu,
  app,
  desktopCapturer,
  ipcMain,
  net,
  protocol,
  screen,
  session,
  shell,
} from 'electron';
import { OWNER_PRIORITY_PAUSE_MS, type IpcResult } from '@tf/protocol';
import {
  APP_ORIGIN,
  APP_SCHEME,
  buildCsp,
  isAllowedNavigation,
  safeRendererPath,
} from '../../../desktop/src/main/security';
import { createFileLogger } from '../../../desktop/src/main/logger';
import { labContract, type LabChannel, type LabEvent } from './contract';
import { runTfAudio } from './audio';
import { createHookMonitor, runPriorityLoop, type HookMonitor } from './hooks';
import { createDriver, runInputTest, type InputDriver } from './input';
import { detectRadmin, testRadminBind } from './radmin';
import { ReportStore, resolveLabDir, safeLabFile } from './report';
import { copyTfLog, killTf, listenAnnounces, listTfProcesses, roomPortFree } from './tools';

/**
 * Laboratório do Trickster (Etapa 2.5) — ferramenta de teste, separada do app principal.
 * Tem permissões extras (tela, microfone, entrada simulada) que o app principal não tem.
 */

const testRoot = !app.isPackaged && process.env['TF_TEST_ROOT'];
if (testRoot) {
  app.setPath('desktop', testRoot);
  app.setPath('appData', testRoot);
}
const userData = join(app.getPath('appData'), 'Trickster Laboratorio');
app.setPath('userData', userData);
const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'] || undefined;

let labDir = '';
let log = createFileLogger(join(userData, 'logs'), !app.isPackaged);
let report: ReportStore | null = null;
let mainWindow: BrowserWindow | null = null;
let driver: InputDriver | null = null;
let monitor: HookMonitor | null = null;

process.on('uncaughtException', (err) => log.error('Erro não tratado (lab)', err));
process.on('unhandledRejection', (reason) => log.error('Promessa rejeitada (lab)', reason));

app.setAppUserModelId('com.trickster.lab');
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

app.on('web-contents-created', (_e, contents) => {
  contents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url, devServerUrl)) event.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

const LAB_PERMISSIONS = new Set(['media', 'display-capture', 'speaker-selection']);

function emit(e: LabEvent): void {
  mainWindow?.webContents.send('lab:event', e);
}

function isTrustedSender(url: string): boolean {
  if (url.startsWith(`${APP_ORIGIN}/`)) return true;
  return !!devServerUrl && url.startsWith(new URL(devServerUrl).origin);
}

function getDriver(): InputDriver | { error: string } {
  if (driver) return driver;
  if (!mainWindow) return { error: 'Janela não existe' };
  const r = createDriver(mainWindow);
  if (!r.driver) return { error: r.error ?? 'indisponível' };
  driver = r.driver;
  return driver;
}

function getMonitor(): HookMonitor | { error: string } {
  if (monitor) return monitor;
  const r = createHookMonitor(emit);
  if (!r.monitor) return { error: r.error ?? 'indisponível' };
  monitor = r.monitor;
  return monitor;
}

type Handler = (req: unknown) => unknown;

const handlers: Record<LabChannel, Handler> = {
  'lab:info': async () => {
    const ver = await runTfAudio(['version'], 10_000);
    return {
      appVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      osRelease: release(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      pid: process.pid,
      labDir,
      tfAudio: ver,
      displays: screen.getAllDisplays().map((d) => ({
        id: d.id,
        bounds: d.bounds,
        scaleFactor: d.scaleFactor,
        primary: d.id === screen.getPrimaryDisplay().id,
      })),
    };
  },
  'lab:self-pid': () => ({ pid: process.pid }),
  'lab:audio-sessions': () => runTfAudio(['sessions']),
  'lab:audio-devices': () => runTfAudio(['devices']),
  'lab:audio-capture': async (req) => {
    const r = req as { mode: string; pids: number[]; seconds: number; tone?: number; file: string };
    const out = safeLabFile(labDir, r.file);
    if (!out) throw new Error('arquivo inválido');
    const args = [
      'capture',
      '--mode',
      r.mode,
      '--pids',
      r.pids.join(','),
      '--seconds',
      String(r.seconds),
      '--out',
      out,
    ];
    if (r.tone) args.push('--tone', String(r.tone));
    return runTfAudio(args, (r.seconds + 15) * 1000);
  },
  'lab:input-run': async (req) => {
    const r = req as { target: never; textBox: never };
    const d = getDriver();
    if ('error' in d) return { ok: false, error: d.error };
    return runInputTest(d, mainWindow!, r.target, r.textBox, (step) =>
      emit({ kind: 'input-step', step }),
    );
  },
  'lab:input-abort': () => {
    driver?.abort();
    driver?.releaseAll();
    driver = null; // próximo teste cria um novo (sem o estado "cancelado")
    return { ok: true };
  },
  'lab:hooks-start': () => {
    const m = getMonitor();
    if ('error' in m) return { ok: false, error: m.error };
    return m.start();
  },
  'lab:hooks-stop': () => {
    monitor?.stop();
    return { ok: true };
  },
  'lab:inject': async (req) => {
    const { what } = req as { what: 'f8' | 'ctrl-alt-space' | 'mouse-nudge' };
    const d = getDriver();
    if ('error' in d) return { ok: false, error: d.error };
    mainWindow?.focus();
    await new Promise((r) => setTimeout(r, 150));
    try {
      if (what === 'f8') await d.chord({ hold: [], key: { scan: 0x42, code: 'F8' } });
      else if (what === 'ctrl-alt-space')
        await d.chord({
          hold: [
            { scan: 0x1d, code: 'ControlLeft' },
            { scan: 0x38, code: 'AltLeft' },
          ],
          key: { scan: 0x39, code: 'Space' },
        });
      else {
        const p = d.cursorPos();
        d.moveToPhysical(p.x + 6, p.y + 6);
        await new Promise((r) => setTimeout(r, 40));
        d.moveToPhysical(p.x, p.y);
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      d.releaseAll();
    }
  },
  'lab:priority-run': async (req) => {
    const { area, seconds } = req as {
      area: { x: number; y: number; width: number; height: number };
      seconds: number;
    };
    const d = getDriver();
    if ('error' in d) return { ok: false, error: d.error };
    const m = getMonitor();
    if ('error' in m) return { ok: false, error: m.error };
    if (!m.running) {
      const s = m.start();
      if (!s.ok) return s;
    }
    mainWindow?.focus();
    const center = { x: area.x + area.width / 2, y: area.y + area.height / 2 };
    const radius = Math.max(10, Math.min(area.width, area.height) / 3);
    const result = await runPriorityLoop(
      d,
      m,
      center,
      radius,
      seconds,
      OWNER_PRIORITY_PAUSE_MS,
      emit,
    );
    d.releaseAll();
    return { ...result, pauseMs: OWNER_PRIORITY_PAUSE_MS };
  },
  'lab:radmin': async () => {
    const det = detectRadmin(networkInterfaces());
    if (!det.radmin) return { found: false, interfaces: det.all };
    const bind = await testRadminBind(det.radmin.address);
    return { found: true, radmin: det.radmin, interfaces: det.all, bind };
  },
  'lab:save-result': (req) => {
    const r = req as { test: never; status: never; summary: string; data: unknown };
    report?.save(r.test, r.status, r.summary, r.data);
    return { ok: true, labDir };
  },
  'lab:save-file': (req) => {
    const r = req as { file: string; bytes: Uint8Array };
    const out = safeLabFile(labDir, r.file);
    if (!out) throw new Error('arquivo inválido');
    if (r.bytes.byteLength > 30 * 1024 * 1024) throw new Error('arquivo grande demais');
    writeFileSync(out, r.bytes);
    return { ok: true, path: out };
  },
  'lab:read-file': (req) => {
    const r = req as { file: string };
    const p = safeLabFile(labDir, r.file);
    if (!p || !existsSync(p)) throw new Error('arquivo não encontrado');
    return new Uint8Array(readFileSync(p));
  },
  'lab:open-folder': async () => {
    const err = await shell.openPath(labDir);
    return { ok: !err, error: err || undefined };
  },
  'tool:send-log': async () => {
    const det = detectRadmin(networkInterfaces());
    const devices = await runTfAudio(['devices'], 10_000);
    const lines = [
      `Laboratório: ${app.getVersion()} · Windows ${release()} · Electron ${process.versions.electron}`,
      `Radmin: ${det.radmin ? det.radmin.address : 'não encontrado'}`,
      `Monitores: ${screen
        .getAllDisplays()
        .map((d) => `${d.bounds.width}x${d.bounds.height}@${Math.round(d.scaleFactor * 100)}%`)
        .join(', ')}`,
      `Dispositivos de som: ${devices.ok ? JSON.stringify(devices.data).slice(0, 4_000) : devices.error}`,
    ];
    const r = copyTfLog(app.getPath('appData'), labDir, lines);
    log.info('Registro do Trickster copiado', { ok: r.ok, file: r.logFile });
    return r;
  },
  'tool:processes': () => listTfProcesses(),
  'tool:kill-tf': async () => {
    const r = await killTf();
    log.info('Fantasmas: encerrar todos', r);
    return r;
  },
  'tool:net-scan': async (req) => {
    const { seconds } = req as { seconds: number };
    const det = detectRadmin(networkInterfaces());
    const ip = det.radmin?.address ?? null;
    const [rooms, portFree] = await Promise.all([
      listenAnnounces(ip, seconds),
      ip ? roomPortFree(ip) : Promise.resolve(null),
    ]);
    return { radmin: ip, rooms, portFree };
  },
};

function registerIpc(): void {
  for (const channel of Object.keys(labContract) as LabChannel[]) {
    const schema = labContract[channel].request;
    ipcMain.handle(channel, async (event, ...args): Promise<IpcResult<unknown>> => {
      if (!isTrustedSender(event.senderFrame?.url ?? ''))
        return { ok: false, error: 'Origem não autorizada' };
      if (args.length > 1) return { ok: false, error: 'Pedido inválido' };
      const parsed = schema.safeParse(args[0]);
      if (!parsed.success)
        return { ok: false, error: `Pedido inválido: ${parsed.error.issues[0]?.message ?? ''}` };
      try {
        return { ok: true, data: await handlers[channel](parsed.data) };
      } catch (err) {
        log.error(`lab: erro em ${channel}`, err);
        return { ok: false, error: err instanceof Error ? err.message : 'Erro interno' };
      }
    });
  }
}

function registerAppProtocol(): void {
  const root = resolve(__dirname, '../renderer');
  const csp = buildCsp('production');
  protocol.handle(APP_SCHEME, async (request) => {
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

function applySession(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(LAB_PERMISSIONS.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => LAB_PERMISSIONS.has(permission));
  // Teste 2 e 5: captura do monitor principal; som do sistema por loopback quando pedido.
  ses.setDisplayMediaRequestHandler(
    (request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'] })
        .then((sources) => {
          const primaryId = String(screen.getPrimaryDisplay().id);
          const src = sources.find((s) => s.display_id === primaryId) ?? sources[0];
          if (!src) return callback({});
          callback(request.audioRequested ? { video: src, audio: 'loopback' } : { video: src });
        })
        .catch((err: unknown) => {
          log.error('getSources falhou', err);
          callback({});
        });
    },
    { useSystemPicker: false },
  );
  if (devServerUrl) {
    const csp = buildCsp('development', devServerUrl);
    ses.webRequest.onHeadersReceived((details, cb) =>
      cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } }),
    );
  }
}

function createWindow(): void {
  const iconPath = resolve(__dirname, '../../resources/icon.png');
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    // Pequeno o bastante para dividir a tela com o equipe (pedido do usuário).
    minWidth: 560,
    minHeight: 480,
    show: false,
    title: 'Trickster — Laboratório',
    backgroundColor: '#0D0F17',
    autoHideMenuBar: true,
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  mainWindow.on('page-title-updated', (e) => e.preventDefault());
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    monitor?.stop();
    driver?.releaseAll();
    mainWindow = null;
  });
  void mainWindow.loadURL(devServerUrl ?? `${APP_ORIGIN}/index.html`);
}

app
  .whenReady()
  .then(() => {
    Menu.setApplicationMenu(null);
    labDir = resolveLabDir(app.getPath('desktop'), userData);
    log = createFileLogger(labDir, !app.isPackaged);
    report = new ReportStore(labDir, {
      laboratorio: app.getVersion(),
      windows: release(),
      electron: process.versions.electron,
      chromium: process.versions.chrome,
    });
    registerAppProtocol();
    applySession();
    registerIpc();
    createWindow();
    log.info(`Laboratório iniciado; resultados em ${labDir}`);
  })
  .catch((err: unknown) => {
    log.error('Falha ao iniciar o laboratório', err);
    app.quit();
  });

app.on('will-quit', () => {
  monitor?.stop();
  driver?.releaseAll();
});
app.on('window-all-closed', () => app.quit());
