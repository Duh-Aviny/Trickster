/**
 * Teste de fumaça do app compilado (Electron real, interface real, IPC real).
 * Uso (Linux, tela virtual):  xvfb-run -a node tests/smoke-electron.mjs
 *
 * Verifica: abre a janela; título; interface carrega; navegação; IPC devolve a versão;
 * a interface não tem acesso ao Node; navegação externa e janelas novas são bloqueadas;
 * CSP de produção ativa; perfil separado funciona.
 * Etapa 3: primeira vez pede o nome; DUAS cópias (perfis separados, rede fingida em
 * 127.0.0.1) — criar sala, aparecer na lista da outra, entrar direto (sala aberta), remover e
 * voltar batendo na porta, aceitar, cartas,
 * fechar a sala e o aviso chegar do outro lado.
 * Etapa 5: microfone de mentira do Chromium (bipe) e "som do computador" de mentira (tom de
 * 440 Hz): voz entre as cópias, anel dourado, mudo/ensurdecer, som junto com a tela, lista de
 * programas, câmera proibida, dica da tela cheia, medidor das Configurações, sons do programa.
 */
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(root, 'apps/desktop');
const shotsDir = join(root, 'tests/artifacts');
mkdirSync(shotsDir, { recursive: true });

const results = [];
/** Captura a janela pelo próprio Electron (funciona em tela virtual). */
async function shot(app, file) {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    const img = await w.webContents.capturePage();
    return img.toPNG().toString('base64');
  });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(file, Buffer.from(png, 'base64'));
}

/** 0.4.12: Ajustes abrem por cima (engrenagem do cantinho) e trocam de seção. */
async function openSettings(win, section) {
  if ((await win.getByTestId('settings-dialog').count()) === 0) {
    await win.getByRole('button', { name: 'Ajustes', exact: true }).click();
    await win.getByTestId('settings-dialog').waitFor({ timeout: 5_000 });
  }
  if (section) await win.getByTestId(`settings-tab-${section}`).click();
}
async function closeSettings(win) {
  if ((await win.getByTestId('settings-dialog').count()) > 0) {
    await win.getByTestId('settings-close').click();
    await win.getByTestId('settings-dialog').waitFor({ state: 'detached', timeout: 5_000 });
  }
}

/** Carta de uma pessoa na sala (0.4.6). */
const card = (win, name) => win.locator(`[data-testid="member-card"][aria-label="${name}"]`);

const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.info(`${ok ? '✔' : '✘'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const testRoot = mkdtempSync(join(tmpdir(), 'trickster-smoke-'));
process.env.TF_TEST_ROOT = testRoot;
process.env.TF_FAKE_INPUT = '1';
process.on('exit', () => rmSync(testRoot, { recursive: true, force: true, maxRetries: 3 }));

/**
 * 0.4.14: mede uma animação quadro a quadro (requestAnimationFrame dentro da página): posição
 * e "rostos" do elemento que gira (`.seat-flip` dentro de `sel`).
 */
async function startSampler(win, sel, ms) {
  await win.evaluate(
    ({ sel, ms }) => {
      const out = [];
      window.__tfSamples = out;
      const t0 = performance.now();
      const rr = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return [r.left, r.top, r.width, r.height];
      };
      const tick = () => {
        const seat = document.querySelector(sel);
        const flip = seat?.querySelector('.seat-flip');
        out.push({
          t: performance.now() - t0,
          phase: seat?.dataset.phase ?? null,
          m: flip ? getComputedStyle(flip).transform : '',
          front: rr(seat?.querySelector('.seat-front')),
          back: rr(seat?.querySelector('.seat-back')),
          seat: rr(seat),
        });
        if (performance.now() - t0 < ms) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    { sel, ms },
  );
}
/** 0.5.4: anota cada animação começada (quem, quanto tempo, espera, primeiro/meio/último quadro). */
async function logAnims(win) {
  await win.evaluate(() => {
    window.__tfAnims = [];
    if (window.__tfAnimsOn) return;
    window.__tfAnimsOn = true;
    const orig = Element.prototype.animate;
    Element.prototype.animate = function (k, o) {
      const list = Array.isArray(k) ? k : [];
      const tr = (f) => String(f?.transform ?? '');
      window.__tfAnims.push({
        cls: String(this.className),
        id: this.getAttribute('data-seat-id') ?? this.getAttribute('aria-label') ?? '',
        dur: typeof o === 'number' ? o : (o?.duration ?? 0),
        delay: typeof o === 'object' ? (o?.delay ?? 0) : 0,
        first: tr(list[0]),
        mid: tr(list[Math.floor(list.length / 2)]),
        last: tr(list[list.length - 1]),
        lastOpacity: list[list.length - 1]?.opacity ?? null,
        spinning: this.classList.contains('spinning'),
      });
      return orig.call(this, k, o);
    };
  });
}
const animsOf = (win) => win.evaluate(() => window.__tfAnims ?? []);
const center = (r) => [r[0] + r[2] / 2, r[1] + r[3] / 2];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/**
 * Confere que foi UM movimento contínuo: durou perto do combinado, nunca ficou parado no meio
 * (mais de 120 ms com a mesma posição), começou onde a carta estava (sem pulo) e terminou no
 * lugar final.
 */
function analyzeTurn(samples, { from, to, dur, startFace = 'front', endFace = 'back' }) {
  const moving = samples.filter((s) => s.m && s.m !== 'none');
  if (moving.length < 8) return { ok: false, why: `poucos quadros (${moving.length})` };
  const length = moving[moving.length - 1].t - moving[0].t;
  let still = 0;
  let since = moving[0].t;
  for (let i = 1; i < moving.length; i++) {
    if (moving[i].m === moving[i - 1].m) still = Math.max(still, moving[i].t - since);
    else since = moving[i].t;
  }
  const first = moving[0][startFace];
  const last = samples[samples.length - 1];
  const end = last[endFace] ?? last.seat;
  const startGap = first ? dist(center(first), center(from)) : 999;
  const endGap = end ? dist(center(end), center(to)) : 999;
  let gap = 0;
  for (let i = 1; i < moving.length; i++) gap = Math.max(gap, moving[i].t - moving[i - 1].t);
  const ok =
    length > dur * 0.75 && length < dur * 1.8 && still < 120 && startGap < 30 && endGap < 6;
  return {
    ok,
    why: `${Math.round(length)} ms, ${moving.length} quadros, maior parada ${Math.round(still)} ms, maior intervalo entre quadros ${Math.round(gap)} ms, começo a ${Math.round(startGap)} px, fim a ${Math.round(endGap)} px`,
  };
}
/** Grava os quadros da tela durante uma animação (para conferir a olho; nunca falha o teste). */
async function recordFrames(win, prefix) {
  try {
    const cdp = await win.context().newCDPSession(win);
    const frames = [];
    cdp.on('Page.screencastFrame', (f) => {
      frames.push(f.data);
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 75, everyNthFrame: 1 });
    return async () => {
      await cdp.send('Page.stopScreencast').catch(() => {});
      frames.forEach((d, i) =>
        writeFileSync(
          join(shotsDir, `${prefix}-${String(i).padStart(2, '0')}.jpg`),
          Buffer.from(d, 'base64'),
        ),
      );
      await cdp.detach().catch(() => {});
      return frames.length;
    };
  } catch {
    return async () => 0;
  }
}
const rectOf = (loc) =>
  loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.left, r.top, r.width, r.height];
  });

async function run(profileArgs = [], extraEnv = {}, chromiumArgs = []) {
  const app = await electron.launch({
    args: [appDir, '--no-sandbox', ...chromiumArgs, ...profileArgs],
    env: { ...process.env, ELECTRON_RENDERER_URL: '', ...extraEnv },
    timeout: 30_000,
  });
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  return { app, win };
}

const { app, win } = await run();
try {
  check('janela abre', true);
  const winTitle = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getTitle(),
  );
  check('título da janela', winTitle === 'Trickster', winTitle);
  check(
    'carrega pela origem segura app://',
    win.url().startsWith('app://twisted-fate/'),
    win.url(),
  );

  await win.getByRole('heading', { name: 'Bem-vindo ao Trickster' }).waitFor({ timeout: 10_000 });
  check('tela inicial aparece', true);
  check('barra de título do tema aparece', await win.getByTestId('titlebar').isVisible());
  // D-107: só o alfabeto latino em woff2 — as fontes do tema têm de carregar mesmo assim.
  const fonts = await win.evaluate(async () => {
    const want = ['Inter 400', 'Inter 600', 'Inter 700', 'Cinzel 700', 'Cinzel Decorative 700'];
    const faces = [...document.fonts];
    await Promise.all(faces.map((f) => f.load().catch(() => null)));
    const ok = faces
      .filter((f) => f.status === 'loaded')
      .map((f) => `${f.family.replace(/['"]/g, '')} ${f.weight}`);
    return want.filter((w) => !ok.includes(w));
  });
  check('fontes do tema carregam (com acentos)', fonts.length === 0, fonts.join(', ') || 'todas');
  const askName = await win
    .getByRole('dialog')
    .getByText('Como seus amigos vão te ver?')
    .isVisible();
  check('primeira vez: pergunta o nome', askName);
  await win.waitForTimeout(400);
  await shot(app, join(shotsDir, 'primeira-vez.png'));
  await win.getByLabel('Seu nome').fill('Alice');
  await win.getByRole('button', { name: 'Continuar' }).click();
  await win.getByRole('dialog').waitFor({ state: 'detached', timeout: 5_000 });
  check('nome salvo fecha a pergunta', true);
  await shot(app, join(shotsDir, 'inicio.png'));

  const isolation = await win.evaluate(() => ({
    require: typeof globalThis.require,
    process: typeof globalThis.process,
    module: typeof globalThis.module,
    tfKeys: Object.keys(window.tf ?? {}).sort(),
    tfFrozen: Object.isFrozen(window.tf),
  }));
  check(
    'interface sem acesso ao Node (require/process/module)',
    isolation.require === 'undefined' &&
      isolation.process === 'undefined' &&
      isolation.module === 'undefined',
    JSON.stringify(isolation),
  );
  check(
    'API exposta é só a lista fechada',
    JSON.stringify(isolation.tfKeys) ===
      JSON.stringify(
        [
          'answerKnock',
          'cancelKnock',
          'createRoom',
          'getAppInfo',
          'getNetSnapshot',
          'getSettings',
          'knock',
          'knockAddress',
          'leaveRoom',
          'onNetSnapshot',
          'renameRoom',
          'reportError',
          'setDisplayName',
          'listShareSources',
          'chooseShareSource',
          'setShareState',
          'sendSignal',
          'onSignal',
          'logInfo',
          'setAudioSettings',
          'setMic',
          'setAppAudioEnabled',
          'setAppAudio',
          'getAppAudioState',
          'setAppAudioPreview',
          'setAvatar',
          'setAvatarCrop',
          'clearAvatar',
          'getUpdateState',
          'startUpdate',
          'setDistributeUpdates',
          'updateNotesSeen',
          'onUpdateState',
          'floatMoveBy',
          'floatResizeBy',
          'floatSetOpacity',
          'floatSetAspect',
          'onAppAudio',
          'onPcm',
          'uninstall',
          'removeMember',
          'requestAttention',
          'choosePhoto',
          'forgetPhoto',
          'setRoomName',
          'chatGet',
          'chatSend',
          'chatEdit',
          'chatDelete',
          'chatReact',
          'chatTyping',
          'chatUploadBegin',
          'chatUploadChunk',
          'chatUploadEnd',
          'chatUploadCancel',
          'chatMedia',
          'chatSave',
          'openLink',
          'onChat',
          'onShareWindow',
          'controlGrant',
          'controlEnd',
          'controlInput',
          'controlOverlay',
          'controlLocal',
          'onControlState',
          'onControlCursor',
        ].sort(),
      ) && isolation.tfFrozen,
    JSON.stringify(isolation.tfKeys),
  );

  // 0.4.12: sem abas na esquerda; Início novo e Ajustes numa janela por cima.
  check(
    'sem abas Início/Ajustes/Sobre na esquerda',
    (await win.getByRole('navigation', { name: 'Navegação' }).count()) === 0,
  );
  check(
    'Início novo: cartão, microfone, rede, versão e "Criar sala"',
    (await win.getByTestId('home-mic').isVisible()) &&
      (await win.getByTestId('home-net').isVisible()) &&
      (await win.getByTestId('home-version').isVisible()) &&
      (await win.getByTestId('home-create').isVisible()),
  );
  await openSettings(win, 'sobre');
  const version = await win.getByTestId('app-version').textContent({ timeout: 10_000 });
  check('IPC real devolve a versão (tela Sobre)', version === '0.6.0', String(version));
  await win.waitForTimeout(300);
  await shot(app, join(shotsDir, 'sobre.png'));
  // Etapa 5-Desinstalar: fora do programa instalado não há botão, e pedir mesmo assim é recusado.
  check(
    'sem instalador (testes): botão "Desinstalar" não aparece',
    (await win.getByTestId('btn-uninstall').count()) === 0,
  );
  const refused = await win.evaluate(() => window.tf.uninstall());
  await win.waitForTimeout(500);
  check(
    'pedido de desinstalar sem desinstalador é recusado (programa continua aberto)',
    refused.ok && refused.data.ok === false && !win.isClosed(),
  );

  // D-098: o motor de vídeo oferece os endereços de TODAS as placas (inclusive uma 26.x, que
  // no ambiente de testes é criada como apelido da placa de rede), mas o microfone segue negado.
  const addrs = await win.evaluate(
    () =>
      new Promise((res) => {
        const pc = new RTCPeerConnection({ iceServers: [] });
        pc.addTransceiver('video');
        const c = new Set();
        pc.onicecandidate = (e) => {
          if (e.candidate) c.add(e.candidate.candidate.split(' ')[4]);
          else res([...c]);
        };
        void pc.createOffer().then((o) => pc.setLocalDescription(o));
        setTimeout(() => res([...c]), 4000);
      }),
  );
  if (addrs.some((a) => a.startsWith('26.')) || process.env.TF_EXPECT_RADMIN_ALIAS) {
    check(
      'vídeo oferece o endereço da placa 26.x (Radmin)',
      addrs.some((a) => a.startsWith('26.')),
      addrs.join(', '),
    );
  } else {
    check('vídeo oferece endereços de rede', addrs.length > 0, addrs.join(', '));
  }
  const mic = await win.evaluate(() =>
    navigator.mediaDevices.getUserMedia({ audio: true }).then(
      () => 'liberado',
      (e) => e.name,
    ),
  );
  // Sem microfone no ambiente de testes: a permissão passa e o Chromium diz "não encontrado".
  check('sem microfone: aviso de "não encontrado" (sem travar)', mic === 'NotFoundError', mic);

  // IPC com dados inválidos é recusado pelo processo principal.
  const badIpc = await win.evaluate(() => window.tf.reportError({ message: 1, source: 'x' }));
  check('IPC recusa dados inválidos', badIpc && badIpc.ok === false, JSON.stringify(badIpc));

  // Janela nova bloqueada.
  const opened = await win.evaluate(() => window.open('https://example.com') === null);
  check('window.open bloqueado', opened);
  check('nenhuma janela extra criada', app.windows().length === 1, String(app.windows().length));

  // CSP: script inline não executa.
  const inlineRan = await win.evaluate(
    () =>
      new Promise((resolve) => {
        window.__inline = false;
        const s = document.createElement('script');
        s.textContent = 'window.__inline = true';
        document.body.appendChild(s);
        setTimeout(() => resolve(window.__inline), 200);
      }),
  );
  check('CSP bloqueia script inline', inlineRan === false);

  // Navegação externa bloqueada.
  await win.evaluate(() => {
    window.location.href = 'https://example.com/';
  });
  await win.waitForTimeout(800);
  check('navegação externa bloqueada', win.url().startsWith('app://twisted-fate/'), win.url());

  const info = await app.evaluate(({ app: a }) => ({
    userData: a.getPath('userData'),
    packaged: a.isPackaged,
  }));
  check('pasta de dados do perfil principal', !info.userData.includes('perfis'), info.userData);
} catch (err) {
  check('erro inesperado no teste', false, String(err));
} finally {
  await app.close();
}

// Segunda cópia com perfil separado (simula "duas pessoas" no mesmo PC).
const second = await run(['--perfil=teste2']);
try {
  await second.win
    .getByRole('heading', { name: 'Bem-vindo ao Trickster' })
    .waitFor({ timeout: 10_000 });
  const title = await second.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getTitle(),
  );
  check('perfil separado: título indica o perfil', title === 'Trickster — teste2', title);
  await second.win
    .getByTestId('titlebar')
    .getByText('teste2', { exact: false })
    .waitFor({ timeout: 5_000 });
  check('perfil separado: barra do tema mostra o perfil', true);
  const userData = await second.app.evaluate(({ app: a }) => a.getPath('userData'));
  check('perfil separado: pasta própria', /perfis[\\/]teste2$/.test(userData), userData);
} catch (err) {
  check('erro no teste de perfil', false, String(err));
} finally {
  await second.app.close();
}

// ── Etapa 3: duas cópias se encontrando na "rede" ────────────────────────────
const netEnv = (listen, send) => ({
  TF_NET_IP: '127.0.0.1',
  TF_DISCOVERY_LISTEN: String(listen),
  TF_DISCOVERY_SEND: String(send),
});
// Microfone de mentira do Chromium (bipe) e som do computador de mentira (tom de 440 Hz).
const fakeMedia = ['--use-fake-device-for-media-stream'];
const audioEnv = { TF_FAKE_APP_AUDIO: '1' };
const a = await run(
  ['--perfil=sala-a'],
  { ...netEnv(47_811, 47_812), ...audioEnv, TF_FAKE_WINDOWS: '1', TF_FAKE_INPUT: '1' },
  fakeMedia,
);
const b = await run(['--perfil=sala-b'], { ...netEnv(47_812, 47_811), ...audioEnv }, fakeMedia);

/** Volume (RMS) mais alto do som que toca num <audio> da página, medido por 3 s. */
const loudness = (win, testId) =>
  win.evaluate(async (id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    const stream = el?.srcObject;
    if (!stream || stream.getAudioTracks().length === 0) return -1;
    const ac = new AudioContext();
    const an = ac.createAnalyser();
    an.fftSize = 512;
    ac.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    let peak = 0;
    for (let i = 0; i < 150; i++) {
      await new Promise((r) => setTimeout(r, 20));
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      peak = Math.max(peak, Math.sqrt(sum / buf.length));
    }
    await ac.close();
    return Math.round(peak * 1000) / 1000;
  }, testId);

/** Anota cada som que o programa manda tocar (para conferir os sons do programa). */
const recordSounds = (win) =>
  win.evaluate(() => {
    window.__played = [];
    const orig = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      if (this.src) window.__played.push(this.src.split('/').pop());
      return orig.apply(this, args);
    };
  });
try {
  await recordSounds(b.win);
  for (const [p, name] of [
    [a, 'Alice'],
    [b, 'Lucas'],
  ]) {
    await p.win.getByLabel('Seu nome').fill(name);
    await p.win.getByRole('button', { name: 'Continuar' }).click();
    await p.win.getByRole('dialog').waitFor({ state: 'detached', timeout: 5_000 });
  }

  // Aba Rede (0.4.6): cada cópia vê a outra, mesmo sem sala.
  await b.win.getByTestId('tab-rede').click();
  const seen = await b.win
    .getByTestId('person-Alice')
    .waitFor({ timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  check(
    'aba Rede: a outra cópia aparece, "No início"',
    seen && (await b.win.getByTestId('person-Alice').textContent()).includes('No início'),
  );
  await shot(b.app, join(shotsDir, 'aba-rede.png'));
  await b.win.getByTestId('rp-collapse').click();
  check(
    'painel da direita recolhe numa faixa fina',
    await b.win.getByTestId('rail-rede').isVisible(),
  );
  await b.win.getByTestId('rail-rede').click();
  await b.win.getByTestId('network-list').waitFor({ timeout: 3_000 });

  // 0.4.8: foto de perfil. Alice escolhe uma foto (passa pela redução real), ajusta o zoom e
  // salva; o Beto vê a foto na aba Rede (baixada do balcão do Alice).
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAACAElEQVR4Xu2bMVICURQEP5aRhzD2CAYewnMYewxjz+ExPJGxAVUUJQULb2beR7Y7hx17e4FaYfP0+DLgOHfIOQ2CEKRBQRSkQUEUpEFBFKRBQRSkQUEUpEFBFKRBQRSkca893MD358KTPL8ZjlJmM+WW66KUY/TL6hZUVrNPp6YmQRYvhzSY6ngXC9kZI/jMO7IF5dT8IZdSsKA2O9GUUoI67WwJHTEiKLR1kcRx/YISK8/HfnSzIPu+At4NTkHeZQrGJTZBxk0WXHs8glxrvFhWeQTdMAZBlhMVQt+mCtIXpBEXqoJuHgQtIAkS621D2SkJWgN1Qcpp6ae8dtp/Nb7eHy7V9Prxc+lDdOoFrQQEZd7Fypf0RGqbKShT0HqgIArSoCAK0qAgCtKgIArSKBaU+7pJjtrmoqD1gKAFpt0wm3L3q0C9oNolPYvy2rqglSAJKp+WZpSdkqA1gKDwJ2ml3h7EhYaCxAVR9G0GQbeNR5B+ohJYVnkEjeFZY8RiZwyfoKty5LJjFnQljox2/IKmO/LaiQia6MhuJyVoiqOEnaCgZkchO2OEf5K5pfa9kzPJqdli+xx0gtzfkHvmHdkf9R5iqanByzRB4kXXqWZLd0GFpvql7DNf0JXT8SL9r0HQAghCkAYFUZAGBVGQBgVRkAYFUZAGBVGQBgVRkMYvjNxUoyEWL10AAAAASUVORK5CYII=',
    'base64',
  );
  await a.win.getByTestId('open-profile').click();
  const prof = a.win.getByTestId('profile-editor');
  await prof
    .getByTestId('avatar-file')
    .setInputFiles({ name: 'eu.png', mimeType: 'image/png', buffer: png });
  await prof.getByRole('slider', { name: 'Zoom' }).waitFor({ timeout: 5_000 });
  await prof.getByRole('slider', { name: 'Zoom' }).fill('180');
  await new Promise((r) => setTimeout(r, 500));
  await shot(a.app, join(shotsDir, 'perfil.png'));
  await prof.getByRole('button', { name: 'Salvar' }).click();
  await prof.getByText('Salvo.').waitFor({ timeout: 5_000 });
  // 0.5.0: "Guardar também em Minhas fotos" vem marcado → a foto fica na coleção.
  check(
    'Minhas fotos: a foto nova ficou guardada (caixinha marcada por padrão)',
    (await prof.getByTestId('my-photo').count()) === 1,
  );
  await closeSettings(a.win);
  check(
    'perfil: a foto aparece no meu cantinho',
    (await a.win.getByTestId('open-profile').locator('img.av-img').count()) === 1,
  );
  const photoSeen = await b.win
    .getByTestId('person-Alice')
    .locator('img.av-img')
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  check('aba Rede do amigo mostra a minha foto (baixada do balcão)', photoSeen);
  if (photoSeen) {
    const tr = await b.win
      .getByTestId('person-Alice')
      .locator('img.av-img')
      .evaluate((el) => el.style.transform);
    check('o recorte chega igual para o amigo', tr.startsWith('scale(1.8)'), tr);
  }

  await openSettings(a.win, 'sobre');
  check('consulta do GitHub disponível', await a.win.getByTestId('check-updates').isVisible());
  await closeSettings(a.win);

  await logAnims(a.win);
  await logAnims(b.win);
  await a.win.getByTestId('home-create').click();
  await a.win.getByRole('heading', { name: 'Sala do Alice' }).waitFor({ timeout: 8_000 });
  {
    // 0.5.4: sozinho na sala — só a minha carta sai do monte, de costas, e vira de frente.
    const deal = (await animsOf(a.win)).filter((x) => /\bseat\b/.test(x.cls) && x.dur === 820);
    check(
      'criar sala: só a minha carta é distribuída do monte (vira de frente, 0,82 s)',
      deal.length === 1 &&
        deal[0].first.includes('rotateY(180deg)') &&
        deal[0].last.includes('rotateY(0deg)') &&
        deal[0].spinning,
      JSON.stringify(deal.map((d) => [d.id.slice(0, 4), d.delay])),
    );
    await a.win.waitForTimeout(1_200);
    await logAnims(a.win);
  }
  await b.win
    .getByTestId('person-Alice')
    .filter({ hasText: 'Na Sala do Alice' })
    .waitFor({ timeout: 8_000 })
    .then(() => check('aba Rede mostra em que sala a pessoa está', true))
    .catch(() => check('aba Rede mostra em que sala a pessoa está', false));
  check(
    'sala criada (dono vê a própria carta Ás)',
    await a.win.getByLabel('Ás de', { exact: false }).first().isVisible(),
  );

  const roomBtn = b.win.getByRole('button', { name: /Sala do Alice/ });
  await roomBtn.waitFor({ timeout: 10_000 });
  check('sala aparece sozinha na lista da outra cópia', true);
  await shot(b.app, join(shotsDir, 'sala-na-lista.png'));
  await roomBtn.click();

  // Sala aberta (D-125): entra direto, sem pedido para o dono.
  await b.win.getByTestId('member-card').nth(1).waitFor({ timeout: 8_000 });
  {
    // 0.5.4: entrando — as duas cartas são distribuídas, uma depois da outra.
    const deal = (await animsOf(b.win)).filter((x) => /\bseat\b/.test(x.cls) && x.dur === 820);
    check(
      'entrar na sala: as cartas saem do monte uma depois da outra (0,19 s)',
      deal.length === 2 && deal[0].delay === 0 && deal[1].delay === 190,
      JSON.stringify(deal.map((d) => d.delay)),
    );
    await a.win.waitForTimeout(900);
    const onA = await animsOf(a.win);
    const novo = onA.find((x) => /\bseat\b/.test(x.cls) && x.dur === 820);
    const meio = onA.find((x) => /\bseat\b/.test(x.cls) && x.dur === 600);
    check(
      'alguém entrou: a carta dele vem do monte e a minha abre espaço com meio giro',
      !!novo &&
        novo.delay === 320 &&
        !!meio &&
        meio.mid.includes('rotateY(90deg)') &&
        meio.last.includes('rotateY(0deg)'),
      JSON.stringify({ novo: novo?.delay, meio: meio?.mid.slice(0, 60) }),
    );
    await logAnims(a.win);
  }
  const cardsB = await b.win.getByTestId('member-card').count();
  check('entra direto na sala aberta: 2 cartas', cardsB === 2, String(cardsB));
  check(
    'na sala, a carta do Alice tem a foto para o Beto',
    await card(b.win, 'Alice')
      .locator('img.av-img')
      .waitFor({ timeout: 8_000 })
      .then(() => true)
      .catch(() => false),
  );
  // Menu do clique direito na carta (0.4.8): sem botão Volume fixo.
  check(
    'a carta não tem mais o botão Volume',
    (await b.win.getByTestId('volume-Alice').count()) === 0,
  );
  await card(b.win, 'Alice').click({ button: 'right' });
  await b.win.getByTestId('card-menu').waitFor({ timeout: 3_000 });
  check(
    'clique direito na carta: volumes; quem não é dono não vê "Remover"',
    (await b.win.getByTestId('card-menu').getByRole('slider').count()) === 2 &&
      (await b.win.getByTestId('menu-remove').count()) === 0,
  );
  await new Promise((r) => setTimeout(r, 500));
  await shot(b.app, join(shotsDir, 'menu-da-carta.png'));
  await b.win.keyboard.press('Escape');
  check('participante recebeu um Rei', await b.win.getByLabel(/^Rei de/).isVisible());
  check(
    'dono não recebeu pedido (sem "bater na porta")',
    (await a.win.getByTestId('knock').count()) === 0,
  );
  const joinToast = a.win.getByTestId('join-toast');
  await joinToast.waitFor({ timeout: 5_000 });
  check(
    'dono vê o aviso "Lucas entrou na sala"',
    (await joinToast.textContent()).includes('Lucas entrou'),
  );
  await a.win.waitForTimeout(350);
  await shot(a.app, join(shotsDir, 'entrou-aviso.png'));

  // D-126: o dono remove → a pessoa sai; tentando voltar, precisa bater na porta.
  await card(a.win, 'Lucas').click({ button: 'right' });
  await a.win.getByTestId('menu-remove').click();
  await a.win.getByTestId('btn-remove-member').click();
  await b.win.getByText('O dono tirou você da sala').waitFor({ timeout: 6_000 });
  check('removido: a pessoa sai e vê o aviso', true);
  {
    // 0.5.4: a carta de quem saiu vira de lado e sai voando; a minha fecha o espaço.
    await a.win.waitForTimeout(300);
    const onA = await animsOf(a.win);
    const sai = onA.find((x) => x.cls.includes('mesa-ghost'));
    const fecha = onA.find((x) => /\bseat\b/.test(x.cls) && x.dur === 600);
    check(
      'alguém saiu: a carta dele vira e sai voando; a minha fecha o espaço com meio giro',
      !!sai && sai.dur === 600 && sai.lastOpacity === 0 && !!fecha,
      JSON.stringify({ sai: sai?.dur, fecha: !!fecha }),
    );
    await a.win.waitForTimeout(700);
    check(
      'a carta de passagem some no fim',
      (await a.win.getByTestId('ghost-leave').count()) === 0,
    );
  }
  await b.win
    .getByRole('button', { name: 'Ok' })
    .click()
    .catch(() => {});
  await roomBtn.waitFor({ timeout: 10_000 });
  await roomBtn.click();
  await b.win.getByTestId('knocking').waitFor({ timeout: 5_000 });
  check(
    'removido que volta precisa bater: "Esperando Alice responder"',
    (await b.win.getByTestId('knocking').textContent()).includes('Esperando Alice'),
  );
  const knock = a.win.getByTestId('knock');
  await knock.waitFor({ timeout: 5_000 });
  check('dono vê "Lucas quer entrar"', (await knock.textContent()).includes('Lucas'));
  await a.win.waitForTimeout(350);
  await shot(a.app, join(shotsDir, 'bateu-na-porta.png'));
  await knock.getByRole('button', { name: 'Aceitar' }).click();
  await b.win.getByTestId('member-card').nth(1).waitFor({ timeout: 8_000 });
  check('dono aceita: volta para a sala', (await b.win.getByTestId('member-card').count()) === 2);
  await a.win.getByTestId('member-card').nth(1).waitFor({ timeout: 5_000 });
  await a.win.waitForTimeout(800); // cartas deslizando / carta nova aparecendo (0.4.14)
  await shot(a.app, join(shotsDir, 'sala-dono.png'));
  await shot(b.app, join(shotsDir, 'sala-participante.png'));

  // ── Etapa 5: voz ──
  const cam = await a.win.evaluate(() =>
    navigator.mediaDevices.getUserMedia({ video: true }).then(
      (s) => {
        s.getTracks().forEach((t) => t.stop());
        return 'liberada';
      },
      (e) => e.name,
    ),
  );
  check('câmera continua proibida (só microfone)', cam === 'NotAllowedError', cam);
  const voiceIn = await b.win
    .waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="voice-audio"]');
        return el?.srcObject?.getAudioTracks().length > 0 ? true : false;
      },
      null,
      { timeout: 15_000 },
    )
    .then(() => true)
    .catch(() => false);
  check('voz conecta entre as duas cópias', voiceIn);
  const ringB = await b.win
    .waitForFunction(
      () =>
        document.querySelector('[data-testid="member-card"][aria-label="Alice"]')?.dataset
          .speaking === 'sim',
      null,
      { timeout: 10_000 },
    )
    .then(() => true)
    .catch(() => false);
  check('anel dourado acende quando o amigo fala (voz chegando)', ringB);
  await shot(b.app, join(shotsDir, 'voz-falando.png'));
  const voiceLevel = await loudness(b.win, 'voice-audio');
  check('a voz chega com som de verdade', voiceLevel > 0.005, String(voiceLevel));

  await a.win.getByTestId('btn-mic').click();
  await card(b.win, 'Alice').getByLabel('no mudo').waitFor({ timeout: 5_000 });
  check('mudo: o outro vê o ícone 🔇', true);
  await b.win.waitForTimeout(1_000);
  const quiet = await b.win
    .waitForFunction(
      () =>
        document.querySelector('[data-testid="member-card"][aria-label="Alice"]')?.dataset
          .speaking === 'nao',
      null,
      { timeout: 3_000 },
    )
    .then(() => true)
    .catch(() => false);
  const mutedLevel = await loudness(b.win, 'voice-audio');
  check('mudo: a voz para de chegar', quiet && mutedLevel < 0.005, String(mutedLevel));
  await a.win.getByTestId('btn-mic').click();

  await b.win.getByTestId('btn-deaf').click();
  await card(a.win, 'Lucas').getByLabel('ensurdecido').waitFor({ timeout: 5_000 });
  const allMuted = await b.win.evaluate(() =>
    [...document.querySelectorAll('.room-audio audio')].every((el) => el.muted),
  );
  check('ensurdecer: o outro vê 🔕 e eu não ouço ninguém', allMuted);
  await b.win.getByTestId('btn-deaf').click();
  await card(a.win, 'Lucas')
    .getByLabel('ensurdecido')
    .waitFor({ state: 'detached', timeout: 5_000 });

  await card(b.win, 'Alice').click({ button: 'right' });
  await b.win.getByRole('slider', { name: 'Voz: Alice' }).fill('40');
  const vol = await b.win.evaluate(
    () => document.querySelector('[data-testid="voice-audio"]')?.volume,
  );
  check('volume da voz de cada amigo', Math.abs((vol ?? 0) - 0.4) < 0.01, String(vol));
  await b.win.keyboard.press('Escape');

  // ── Etapa 4: Alice transmite a tela, Lucas assiste ──
  await a.win.getByRole('button', { name: /Transmitir tela/ }).click();
  const picker = a.win.getByRole('dialog');
  await picker.locator('.picker-item').first().waitFor({ timeout: 10_000 });
  check('janelinha mostra as telas para escolher', true);
  // 0.4.6: o passo 2 (mesa de som) já lista os programas antes de transmitir.
  await picker.getByTestId('mixer-row').filter({ hasText: 'musica' }).waitFor({ timeout: 6_000 });
  check(
    'janela "Começar a transmitir": passo 2 já mostra os programas com som',
    (await picker.getByText('O que os outros ouvem').count()) === 1,
  );
  await shot(a.app, join(shotsDir, 'escolher-tela.png'));
  {
    // 0.5.5: "minimiza" (de mentira) as janelas que o capturador vê → elas somem do
    // capturador e voltam na lista com o selo, sem fechar a janelinha (lista se atualiza).
    const hidden = await a.app.evaluate(() => globalThis.__tfFakeWindows.minimize(''));
    let badge = false;
    if (hidden.length > 0) {
      badge = await picker
        .getByTestId('picker-minimized')
        .first()
        .waitFor({ timeout: 4_000 })
        .then(() => true)
        .catch(() => false);
    }
    check(
      'janela minimizada aparece na lista (com o selo), sem fechar e abrir a janelinha',
      hidden.length > 0 && badge,
      `janelas=${hidden.length}`,
    );
    await shot(a.app, join(shotsDir, 'lista-minimizadas.png'));
    await a.app.evaluate(() => globalThis.__tfFakeWindows.unminimize());
  }
  await picker.locator('.picker-item').first().click();
  const myCardBefore = await rectOf(card(a.win, 'Alice'));
  await startSampler(a.win, '.my-share-mini', 3_500);
  const recShare = await recordFrames(a.win, 'anim-transmitir');
  await picker.getByRole('button', { name: 'Transmitir' }).click();
  // 0.4.13: minha carta sai da mesa e vira a miniatura no topo (com o painel ao lado).
  await a.win.getByTestId('my-share').waitFor({ timeout: 10_000 });
  await a.win.locator('.my-share-mini[data-phase="pronta"]').waitFor({ timeout: 5_000 });
  await a.win.waitForTimeout(250);
  await recShare();
  {
    const miniRect = await rectOf(a.win.locator('.my-share-mini'));
    const r = analyzeTurn(await a.win.evaluate(() => window.__tfSamples), {
      from: myCardBefore,
      to: miniRect,
      dur: 1000,
    });
    check('sua carta voa até a miniatura num movimento só (sem pulo nem parada)', r.ok, r.why);
  }
  check(
    'dono transmitindo: a carta dele vira a miniatura no topo (sai da mesa)',
    (await card(a.win, 'Alice').count()) === 0 && (await card(a.win, 'Lucas').count()) === 1,
  );
  check(
    'sem a faixa antiga e sem a aba Som na direita',
    (await a.win.getByTestId('share-bar').count()) === 0 &&
      (await a.win.getByTestId('tab-som').count()) === 0,
  );

  // Do outro lado: brilho na carta e "Assistir" — sem aviso e sem abrir sozinho.
  const liveCard = card(b.win, 'Alice');
  await b.win
    .locator('[data-testid="member-card"][aria-label="Alice"].live')
    .waitFor({ timeout: 8_000 });
  check(
    'quem começa a transmitir: carta com brilho e "Assistir", sem cartãozinho de aviso',
    (await b.win.getByTestId('share-toast').count()) === 0 &&
      (await liveCard.getByRole('button', { name: 'Assistir' }).isVisible()),
  );
  check('a tela não abre sozinha', (await b.win.getByTestId('stream-view').count()) === 0);
  await b.win.waitForTimeout(400);
  await shot(b.app, join(shotsDir, 'carta-transmitindo.png'));
  const cardBefore = await rectOf(liveCard);
  await startSampler(b.win, '[data-testid="member-card"][aria-label="Alice"]', 2_500);
  const recWatch = await recordFrames(b.win, 'anim-assistir');
  await liveCard.getByRole('button', { name: 'Assistir' }).click();
  await b.win
    .locator('[data-testid="member-card"][aria-label="Alice"][data-face="tela"]')
    .waitFor({ timeout: 8_000 });
  check('a carta gira, vira e mostra a tela (mesma carta, na mesa)', true);
  await b.win.waitForTimeout(250);
  await recWatch();
  {
    const r = analyzeTurn(await b.win.evaluate(() => window.__tfSamples), {
      from: cardBefore,
      to: await rectOf(liveCard),
      dur: 1000,
    });
    check('assistir: um movimento só de 1 s (sem pulo no começo nem parada no meio)', r.ok, r.why);
  }
  // 0.4.17: sem barra de baixo; faixa de controles; recolher cartas (só assistindo).
  {
    const semBarra =
      (await a.win.locator('.dock').count()) === 0 && (await b.win.locator('.dock').count()) === 0;
    const faixaA = await a.win
      .getByTestId('mesa-strip')
      .getByTestId('btn-stop-share-strip')
      .count();
    const transmitirNoCantinho = await a.win
      .locator('.user-panel [data-testid="btn-stop-share"]')
      .count();
    const sairNoTopo = await a.win.locator('.head [data-testid="btn-leave"]').count();
    check(
      'sem barra de baixo: Parar na faixa e no Meu cantinho, Fechar sala no topo',
      semBarra && faixaA === 1 && transmitirNoCantinho === 1 && sairNoTopo === 1,
    );
    await logAnims(b.win);
    await b.win.getByTestId('btn-collapse').click();
    await b.win
      .getByTestId('mini-cards')
      .getByTestId('small-card')
      .first()
      .waitFor({ timeout: 3_000 });
    {
      const t = (await animsOf(b.win)).find((x) => x.cls.includes('seat-mini') && x.dur === 750);
      check(
        'Recolher cartas: a carta voa para a faixa com uma volta inteira',
        !!t && t.mid.includes('rotateY(180deg)') && t.last.includes('rotateY(360deg)'),
        t?.mid.slice(0, 70) ?? 'sem animação',
      );
    }
    const names = await b.win
      .getByTestId('mini-cards')
      .getByTestId('small-card')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-name')));
    const naMesa = await b.win.getByTestId('member-card').count();
    const strip = await rectOf(b.win.getByTestId('mesa-strip'));
    const mini = await rectOf(b.win.getByTestId('mini-cards'));
    await b.win.waitForTimeout(700);
    await shot(b.app, join(shotsDir, 'cartas-recolhidas.png'));
    check(
      'Recolher cartas: as outras viram cartas pequenas à direita da faixa; na mesa só a tela',
      names.join(',') === 'Lucas' && naMesa === 1 && mini[0] + mini[2] > strip[0] + strip[2] * 0.7,
      names.join(','),
    );
    await logAnims(b.win);
    await b.win.getByTestId('btn-collapse').click();
    await b.win.getByTestId('member-card').nth(1).waitFor({ timeout: 3_000 });
    {
      const t = (await animsOf(b.win)).find(
        (x) => /\bseat\b/.test(x.cls) && x.dur === 750 && x.last.includes('rotateY(360deg)'),
      );
      check(
        'Mostrar cartas: volta da faixa para a mesa com uma volta inteira (verso aparecendo)',
        !!t && t.spinning,
        t ? t.mid.slice(0, 70) : 'sem animação',
      );
    }
    await b.win.waitForTimeout(700);
    // Ajustes → Visual → Animações desligadas: tudo na hora (nenhuma animação começa).
    await openSettings(b.win, 'visual');
    await b.win.getByTestId('anim-off').click();
    const noMotion = await b.win.evaluate(() =>
      document.documentElement.classList.contains('no-motion'),
    );
    await closeSettings(b.win);
    await logAnims(b.win);
    await b.win.getByTestId('btn-collapse').click();
    await b.win.getByTestId('mini-cards').waitFor({ timeout: 3_000 });
    await b.win.getByTestId('btn-collapse').click();
    await b.win.getByTestId('member-card').nth(1).waitFor({ timeout: 3_000 });
    const semAnim = (await animsOf(b.win)).length;
    check(
      'Ajustes → Visual → Desligadas: recolher/mostrar sem animação nenhuma',
      noMotion && semAnim === 0,
      `no-motion=${noMotion} animações=${semAnim}`,
    );
    await openSettings(b.win, 'visual');
    await b.win.getByTestId('anim-on').click();
    await closeSettings(b.win);
  }

  const playing = await b.win
    .waitForFunction(
      () => {
        const v = document.querySelector('[data-testid="stream-view"] video');
        return v && v.videoWidth > 0 && v.readyState >= 2
          ? `${v.videoWidth}x${v.videoHeight}`
          : false;
      },
      null,
      { timeout: 25_000 },
    )
    .then((h) => h.jsonValue())
    .catch(() => false);
  check('vídeo da tela chega e toca na outra cópia', Boolean(playing), String(playing));
  check(
    'microfone funcionando: sem aviso falso de "microfone sem som"',
    (await a.win.getByTestId('mic-silent').count()) === 0 &&
      (await b.win.getByTestId('mic-silent').count()) === 0,
  );
  const sysLevel = await loudness(b.win, 'system-audio');
  check('som do computador chega junto com a tela', sysLevel > 0.05, String(sysLevel));
  await b.win.getByTestId('stream-status').waitFor({ state: 'detached', timeout: 10_000 });
  check('"Conectando…" some só quando a imagem chega', true);
  check(
    'sem a fileira fixa de botões embaixo da tela',
    (await b.win.getByRole('button', { name: 'Tela cheia' }).count()) === 0,
  );
  // Qualidade "Automática" pela mesa: uma tela aberta → até 720p.
  const sv0 = b.win.getByTestId('stream-video');
  const openMenu = async () => {
    await sv0.click({ button: 'right', position: { x: 60, y: 60 } });
    await b.win.getByTestId('stream-menu').waitFor({ timeout: 3_000 });
  };
  await openMenu();
  {
    const geo = await b.win.evaluate(() => {
      const m = document.querySelector('[data-testid="stream-menu"]');
      const v = document.querySelector('[data-testid="stream-video"]');
      const a = m.getBoundingClientRect();
      const b = v.getBoundingClientRect();
      return {
        noApp: m.parentElement === document.body,
        passa: a.bottom > b.bottom + 1 || a.right > b.right + 1,
        dentro: a.left >= 0 && a.top >= 0 && a.right <= innerWidth && a.bottom <= innerHeight,
        menu: [a.left, a.top, a.right, a.bottom].map(Math.round),
        tela: [b.left, b.top, b.right, b.bottom].map(Math.round),
      };
    });
    check(
      'menu do clique direito por cima do app: passa da borda da tela e fica dentro da janela',
      geo.noApp && geo.passa && geo.dentro,
      JSON.stringify(geo),
    );
    await b.win.keyboard.press('Escape');
    // Perto do canto de baixo/direita da janela: o menu vira para o outro lado.
    const box = await rectOf(sv0);
    await sv0.click({
      button: 'right',
      position: { x: Math.round(box[2]) - 6, y: Math.round(box[3]) - 6 },
    });
    const geo2 = await b.win.evaluate(() => {
      const a = document.querySelector('[data-testid="stream-menu"]').getBoundingClientRect();
      return {
        dentro: a.left >= 0 && a.top >= 0 && a.right <= innerWidth && a.bottom <= innerHeight,
      };
    });
    check('menu perto da borda vira e continua inteiro na janela', geo2.dentro);
    await b.win.keyboard.press('Escape');
    await openMenu();
  }
  await b.win.getByRole('menuitemcheckbox', { name: /Detalhes/ }).click();
  const mesa720 = await b.win
    .waitForFunction(
      () => {
        const t = document.querySelector('[data-testid="stat-res"]')?.textContent ?? '';
        const h = Number(t.split('×')[1]);
        return h > 720 ? t : false;
      },
      null,
      { timeout: 20_000 },
    )
    .then((h) => h.jsonValue())
    .catch(() => false);
  check(
    'na carta da mesa, a "Automática" pede a qualidade máxima (mais que 720p)',
    Boolean(mesa720),
    String(mesa720),
  );
  const details = await b.win.getByTestId('stream-details').textContent();
  check(
    '"Detalhes" (clique direito) mostra formato, quadros e caminho',
    /Formato/.test(details) && /\d+ \/ \d+/.test(details),
    details.replace(/\s+/g, ' ').slice(0, 180),
  );
  await b.win.waitForTimeout(300);
  await shot(b.app, join(shotsDir, 'detalhes.png'));
  await a.win
    .getByTestId('viewers')
    .getByText('1 assistindo', { exact: false })
    .waitFor({ timeout: 8_000 });
  check('a miniatura de quem transmite mostra "1 assistindo"', true);
  await b.win.waitForTimeout(800);
  await shot(b.app, join(shotsDir, 'assistindo.png'));

  // Quem assiste trava "Leve (480p)" e 30 quadros (clique direito) → a imagem que chega diminui.
  await openMenu();
  await b.win
    .getByTestId('stream-menu')
    .getByRole('combobox', { name: 'Qualidade' })
    .selectOption('480');
  await b.win.getByTestId('stream-menu').getByRole('button', { name: '30 qps' }).click();
  await b.win.keyboard.press('Escape');
  const small = await b.win
    .waitForFunction(
      () => {
        const t = document.querySelector('[data-testid="stat-res"]')?.textContent ?? '';
        const h = Number(t.split('×')[1]);
        return h > 0 && h <= 480 ? t : false;
      },
      null,
      { timeout: 20_000 },
    )
    .then((h) => h.jsonValue())
    .catch(() => false);
  check(
    'quem assiste escolhe "Leve (480p)" e a imagem que chega diminui',
    Boolean(small),
    String(small),
  );
  await openMenu();
  await b.win
    .getByTestId('stream-menu')
    .getByRole('combobox', { name: 'Qualidade' })
    .selectOption('auto');
  await b.win.getByTestId('stream-menu').getByRole('button', { name: '60 qps' }).click();
  await b.win.getByRole('menuitemcheckbox', { name: /Detalhes/ }).click();

  // Painel da minha transmissão: prévia maior, quem assiste, limite, trocar e mesa de som.
  await a.win.getByTestId('btn-share-panel').click();
  const spanel = a.win.getByTestId('share-panel');
  await spanel.waitFor({ timeout: 3_000 });
  check(
    'painel da transmissão: "Quem está assistindo: Lucas" e o "Limite"',
    (await spanel.getByTestId('viewers-names').textContent()).includes('Lucas') &&
      (await spanel.getByRole('combobox', { name: 'Limite' }).isVisible()),
  );
  await spanel.getByTestId('btn-open-mixer').click();
  const panel = spanel.getByTestId('app-audio');
  await panel.getByText('musica').waitFor({ timeout: 6_000 });
  const musicRow = panel.getByTestId('mixer-row').filter({ hasText: 'musica' });
  const discordRow = panel.getByTestId('mixer-row').filter({ hasText: /discord/i });
  const musicOn = (await musicRow.getByRole('button', { name: 'Vai junto' }).count()) === 1;
  const discordOn = (await discordRow.getByRole('button', { name: 'Vai junto' }).count()) === 1;
  check('mesa de som (no painel): música "Vai junto", Discord "Só você"', musicOn && !discordOn);
  await a.win.waitForTimeout(300);
  await shot(a.app, join(shotsDir, 'transmitindo.png'));
  await a.win.getByTestId('mixer-master').click();
  await b.win.waitForTimeout(800);
  const offLevel = await loudness(b.win, 'system-audio');
  check('desligar "Som do PC" corta o som do computador', offLevel < 0.01, String(offLevel));
  await a.win.getByTestId('mixer-master').click();
  await a.win.keyboard.press('Escape');
  await spanel.waitFor({ state: 'detached', timeout: 3_000 });
  check('o painel fecha com Esc', true);

  {
    // 0.5.5: trocar para uma janela minimizada → ela abre (atrás) e a transmissão continua;
    // minimizada de novo → aviso para quem transmite; voltou → some. Depois volta para a tela.
    const hidden = await a.app.evaluate(() => globalThis.__tfFakeWindows.minimize(''));
    await a.win.getByTestId('btn-share-panel').click();
    await a.win.getByTestId('btn-switch-share').click();
    const sw = a.win.getByRole('dialog', { name: 'Trocar tela ou janela' });
    const minItem = sw.locator('.picker-item', { has: a.win.getByTestId('picker-minimized') });
    await minItem.first().waitFor({ timeout: 6_000 });
    const minId = await minItem.first().getAttribute('data-id');
    await minItem.first().click();
    await sw.getByRole('button', { name: 'Trocar' }).click();
    await sw.waitFor({ state: 'detached', timeout: 8_000 });
    const restored = await a.app.evaluate(() => [...globalThis.__tfFakeWindows.restored]);
    const hwnd = Number(String(minId).slice(4));
    check(
      'trocar para janela minimizada: ela abre sozinha e a transmissão continua',
      hidden.length > 0 &&
        restored.includes(hwnd) &&
        (await a.win.getByTestId('my-share').count()) === 1,
      `${minId} restored=${restored.join(',')}`,
    );
    await a.app.evaluate(() => globalThis.__tfFakeWindows.unminimize());
    // "Minimiza" de novo (a janela transmitida junto): o app confere a cada 1 s.
    await a.app.evaluate(() => globalThis.__tfFakeWindows.minimize(''));
    const warn = await a.win
      .getByTestId('share-minimized')
      .waitFor({ timeout: 4_000 })
      .then(() => true)
      .catch(() => false);
    check('minimizou a janela transmitida: aviso "imagem parada" para quem transmite', warn);
    await a.app.evaluate(() => globalThis.__tfFakeWindows.unminimize());
    const gone = await a.win
      .getByTestId('share-minimized')
      .waitFor({ state: 'detached', timeout: 4_000 })
      .then(() => true)
      .catch(() => false);
    check('a janela voltou: o aviso some', gone);
    // Volta a transmitir a Tela 1 (o resto do teste espera a tela).
    if ((await a.win.getByTestId('share-panel').count()) === 0) {
      await a.win.getByTestId('btn-share-panel').click();
    }
    await a.win.getByTestId('btn-switch-share').click();
    const sw2 = a.win.getByRole('dialog', { name: 'Trocar tela ou janela' });
    await sw2.locator('.picker-item').first().click();
    await sw2.getByRole('button', { name: 'Trocar' }).click();
    await sw2.waitFor({ state: 'detached', timeout: 8_000 });
    if (await a.win.getByTestId('share-panel').count()) await a.win.keyboard.press('Escape');
  }

  {
    // ── Etapa 6: controle remoto (Lucas controla a tela do Alice; entrada de mentira) ──
    const fake = () => a.app.evaluate(() => globalThis.__tfFakeInput.events.map((e) => ({ ...e })));
    const bVideo = b.win.locator('.seat-stream [data-testid="stream-video"]').first();
    await bVideo.waitFor({ timeout: 5_000 });
    await bVideo.click({ button: 'right' });
    await b.win.getByTestId('menu-request-control').click();
    const ask = a.win.getByTestId('control-ask');
    await ask.waitFor({ timeout: 6_000 });
    check(
      'pedir controle: o dono vê "Lucas quer controlar sua tela" com o aviso de jogos',
      (await a.win.getByRole('dialog').filter({ has: ask }).textContent()).includes(
        'Lucas quer controlar sua tela',
      ) && (await a.win.getByTestId('ctl-warn').count()) === 1,
    );
    await shot(a.app, join(shotsDir, 'pedido-controle.png'));
    await a.win.getByTestId('ctl-accept').click();
    const label = b.win.getByTestId('control-label');
    await label.waitFor({ timeout: 6_000 });
    check(
      'aceitou: quem controla vê "Controlando · Soltar"',
      (await label.textContent()).includes('Controlando'),
    );
    await a.win.waitForTimeout(400);
    const titles = await a.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => w.getTitle()),
    );
    check(
      'no PC do dono abre a camada da borda (janela própria, por cima)',
      titles.some((t) => t.includes('controle')),
      JSON.stringify(titles),
    );
    // Clique no meio da imagem → no PC do dono, o mouse vai para o meio da tela e clica.
    const box = await bVideo.boundingBox();
    await b.win.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await a.win.waitForTimeout(500);
    let ev = await fake();
    const disp = await a.app.evaluate(({ screen }) => screen.getPrimaryDisplay().bounds);
    const down = ev.findIndex((e) => e.t === 'button' && e.b === 0 && e.down);
    const mv = ev[down - 1];
    check(
      'clique de quem controla vira clique no meio da tela do dono',
      down > 0 &&
        mv?.t === 'move' &&
        Math.abs(mv.x - disp.width / 2) < disp.width * 0.06 &&
        Math.abs(mv.y - disp.height / 2) < disp.height * 0.06 &&
        ev.some((e) => e.t === 'button' && e.b === 0 && !e.down),
      JSON.stringify({ mv, disp }),
    );
    await b.win.keyboard.press('a');
    await b.win.mouse.wheel(0, 100);
    await a.win.waitForTimeout(500);
    ev = await fake();
    check(
      'tecla e rodinha também chegam (tecla pelo lugar: "a" = 0x1E)',
      ev.some((e) => e.t === 'key' && e.scan === 0x1e && e.down) &&
        ev.some((e) => e.t === 'key' && e.scan === 0x1e && !e.down) &&
        ev.some((e) => e.t === 'wheel' && e.dy < 0),
      JSON.stringify(ev.slice(-6)),
    );
    // O dono mexeu no mouse: pausa (quem controla vê), e volta sozinho.
    await a.app.evaluate(() => globalThis.__tfFakeInput.physical());
    await b.win.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="control-label"]')
          ?.textContent?.includes('usando o PC'),
      null,
      { timeout: 3_000 },
    );
    check('o dono mexeu no mouse: "Pausado: Alice está usando o PC" para quem controla', true);
    const n0 = (await fake()).length;
    await b.win.keyboard.press('b');
    await a.win.waitForTimeout(300);
    check('durante a pausa, nada de quem controla vira entrada', (await fake()).length === n0);
    await b.win.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="control-label"]')
          ?.textContent?.includes('Controlando'),
      null,
      { timeout: 4_000 },
    );
    check('a pausa acaba sozinha depois de 1,5 s', true);
    // Atalho de emergência: corta na hora para os dois.
    await a.app.evaluate(() => globalThis.__tfFakeInput.emergency());
    await label.waitFor({ state: 'detached', timeout: 4_000 });
    await a.win.getByText('Controle cortado pelo atalho de emergência').waitFor({ timeout: 3_000 });
    const titles2 = await a.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => w.getTitle()),
    );
    check(
      'emergência: controle cortado nos dois PCs e a camada da borda fecha',
      !titles2.some((t) => t.includes('controle')),
      JSON.stringify(titles2),
    );
    // Pedir de novo e soltar pelo lado de quem controla.
    await bVideo.click({ button: 'right' });
    await b.win.getByTestId('menu-request-control').click();
    await a.win.getByTestId('ctl-accept').click({ timeout: 6_000 });
    await label.waitFor({ timeout: 6_000 });
    await b.win.getByTestId('btn-release-control').click();
    await label.waitFor({ state: 'detached', timeout: 3_000 });
    await a.win.getByText('Lucas soltou o controle').waitFor({ timeout: 3_000 });
    check('quem controla clicou em "Soltar": o dono vê "Lucas soltou o controle"', true);
    await a.win.waitForTimeout(300);
    check(
      'depois de soltar, o dono não tem mais ninguém controlando',
      (await a.app.evaluate(() => globalThis.__tfFakeInput.state())).active === false,
    );
  }

  // Tela cheia (D-106): a dica some sozinha e o mouse some parado em cima do vídeo.
  await b.win.mouse.move(5, 5);
  await b.win.waitForTimeout(200);
  await b.win.getByTestId('stream-video').hover();
  const hintOn = await b.win
    .getByTestId('stream-hint')
    .evaluate((el) => el.classList.contains('show'));
  await b.win.waitForTimeout(2_600);
  const hintOff = await b.win
    .getByTestId('stream-hint')
    .evaluate((el) => !el.classList.contains('show'));
  const idle = await b.win
    .getByTestId('stream-video')
    .evaluate((el) => el.classList.contains('idle'));
  check('dica da tela cheia aparece e some em ~2 s', hintOn && hintOff);
  check('mouse parado some de cima do vídeo', idle);

  // 0.4.15: arrastar a borda direita da tela na mesa aumenta (16:9), sem botão nenhum.
  const seatB = card(b.win, 'Alice');
  const rz0 = await rectOf(seatB);
  await b.win.mouse.move(rz0[0] + rz0[2] - 4, rz0[1] + rz0[3] / 2);
  const cursor = await seatB.evaluate((el) => el.dataset.resize ?? '');
  await b.win.mouse.down();
  await b.win.mouse.move(rz0[0] + rz0[2] + 60, rz0[1] + rz0[3] / 2, { steps: 6 });
  await b.win.mouse.move(rz0[0] + rz0[2] + 116, rz0[1] + rz0[3] / 2, { steps: 6 });
  await b.win.mouse.up();
  await b.win.waitForTimeout(300);
  const rz1 = await rectOf(seatB);
  check(
    'arrastar a borda da tela na mesa muda o tamanho sem deformar (16:9)',
    cursor === 'ew' &&
      Math.abs(rz1[2] - rz0[2] - 120) < 6 &&
      Math.abs(rz1[2] / rz1[3] - 16 / 9) < 0.03,
    `${Math.round(rz0[2])}→${Math.round(rz1[2])} px, ${(rz1[2] / rz1[3]).toFixed(3)}`,
  );
  await b.win.mouse.move(5, 5);

  // 0.4.7: zoom só na tela cheia (rodinha), arrastar, menu do clique direito.
  const sv = b.win.getByTestId('stream-video');
  await sv.hover();
  // 0.4.18: com o mouse em cima, a etiqueta com a foto e o nome de quem transmite.
  await b.win.waitForTimeout(300);
  check(
    'mouse em cima da Tela na mesa: etiqueta com a foto e o nome',
    (await sv.getByTestId('stream-who').getAttribute('class')).includes('show') &&
      (await sv.getByTestId('stream-who').textContent()).includes('Alice'),
  );
  // 0.4.16: a rodinha dá zoom também na Tela na mesa (sem rolar a mesa) e arrastar move.
  const scrollBefore = await b.win.evaluate(() => document.querySelector('.room-scroll').scrollTop);
  for (let i = 0; i < 4; i++) await b.win.mouse.wheel(0, -120);
  await b.win.waitForTimeout(250);
  const zMesa = Number(await sv.getAttribute('data-zoom'));
  const scrollAfter = await b.win.evaluate(() => document.querySelector('.room-scroll').scrollTop);
  const svBox = await sv.boundingBox();
  const layer0 = await sv.locator('.zoom-layer').evaluate((el) => el.style.transform);
  await b.win.mouse.move(svBox.x + svBox.width / 2, svBox.y + svBox.height / 2);
  await b.win.mouse.down();
  await b.win.mouse.move(svBox.x + svBox.width / 2 + 40, svBox.y + svBox.height / 2 + 20, {
    steps: 5,
  });
  await b.win.mouse.up();
  const layer1 = await sv.locator('.zoom-layer').evaluate((el) => el.style.transform);
  check(
    'rodinha na Tela na mesa: zoom (sem rolar a mesa) e arrastar move a imagem',
    zMesa > 130 && scrollAfter === scrollBefore && layer1 !== layer0,
    `${zMesa}%`,
  );
  await b.win.waitForTimeout(250);
  await shot(b.app, join(shotsDir, 'zoom-na-mesa.png'));
  await sv.dblclick();
  await b.win.waitForFunction(() => document.fullscreenElement !== null, null, { timeout: 5_000 });
  check('entrar na tela cheia volta o zoom a 100%', (await sv.getAttribute('data-zoom')) === '100');
  const box = await sv.boundingBox();
  await b.win.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.3);
  for (let i = 0; i < 12; i++) await b.win.mouse.wheel(0, -120);
  await b.win.waitForTimeout(300);
  const z = Number(await sv.getAttribute('data-zoom'));
  check('tela cheia: rodinha aproxima e para em 300%', z === 300, String(z));
  check(
    'selo com a porcentagem aparece',
    await b.win.getByTestId('zoom-badge').evaluate((el) => el.classList.contains('show')),
  );
  const before = await sv.locator('.zoom-layer').evaluate((el) => el.style.transform);
  await b.win.mouse.down();
  await b.win.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.6, { steps: 6 });
  await b.win.mouse.up();
  const after = await sv.locator('.zoom-layer').evaluate((el) => el.style.transform);
  check('com zoom, arrastar move a imagem', before !== after && after.includes('scale(3)'));
  await shot(b.app, join(shotsDir, 'tela-cheia-zoom.png'));
  await sv.click({ button: 'right', position: { x: 100, y: 100 } });
  const menu = b.win.getByTestId('stream-menu');
  await menu.waitFor({ timeout: 3_000 });
  check('clique direito abre o menu por cima da tela cheia', await menu.isVisible());
  await b.win.waitForTimeout(400);
  await shot(b.app, join(shotsDir, 'menu-clique-direito.png'));
  await b.win.getByTestId('menu-reset-zoom').click();
  check('"Voltar ao tamanho normal" desfaz o zoom', (await sv.getAttribute('data-zoom')) === '100');
  await b.win.keyboard.press('Escape');
  await b.win.waitForFunction(() => document.fullscreenElement === null, null, { timeout: 5_000 });
  await b.win.waitForTimeout(300);
  {
    const r2 = await rectOf(seatB);
    check(
      'depois da tela cheia, a tela volta do tamanho que eu deixei',
      Math.abs(r2[2] - rz1[2]) < 2,
    );
    // Dois cliques na borda: volta ao tamanho automático (e não entra na tela cheia).
    await b.win.mouse.dblclick(r2[0] + r2[2] - 4, r2[1] + r2[3] / 2);
    await b.win.waitForTimeout(300);
    const r3 = await rectOf(seatB);
    const autoFlex = await seatB.evaluate((el) => el.style.flex === '');
    const fsNow = await b.win.evaluate(() => document.fullscreenElement !== null);
    check(
      'dois cliques na borda: tamanho automático de novo',
      autoFlex && Math.abs(r3[2] - rz1[2]) > 40 && !fsNow,
      `${Math.round(r3[2])} px`,
    );
    await b.win.mouse.move(5, 5);
  }
  check('Esc sai da tela cheia', true);
  check(
    'saindo da tela cheia, a mesa volta como estava (a carta continua mostrando a tela)',
    (await b.win
      .locator('[data-testid="member-card"][aria-label="Alice"][data-face="tela"]')
      .count()) === 1,
  );

  // 0.4.11: assistindo em tela grande, clique direito no nome da lista da esquerda.
  check(
    'Lista de salas: "Live" com coração e o olho do app para quem transmite',
    (await b.win.getByTestId('live-Alice').textContent()) === 'Live' &&
      (await b.win.getByTestId('side-watch-Alice').getAttribute('aria-pressed')) === 'true' &&
      (await b.win.locator('.live-dot').count()) === 0,
  );
  await b.win.getByTestId('side-member-Alice').click({ button: 'right' });
  const sideMenu = b.win.getByTestId('card-menu');
  await sideMenu.waitFor({ timeout: 3_000 });
  check(
    'assistindo: clique direito na lista da esquerda abre o menu da carta',
    (await sideMenu.getByRole('slider').count()) === 2 &&
      (await sideMenu.getByRole('menuitem', { name: /Parar de assistir/ }).count()) === 1,
  );
  const mb = await sideMenu.boundingBox();
  const vw = await b.win.evaluate(() => window.innerWidth);
  check('o menu da lista fica dentro da janela', mb !== null && mb.x >= 0 && mb.x + mb.width <= vw);
  await b.win.waitForTimeout(300);
  await b.win.screenshot({ path: join(shotsDir, 'menu-da-lista.png') });
  await b.win.keyboard.press('Escape');
  await sideMenu.waitFor({ state: 'detached', timeout: 3_000 });

  // 0.4.9: janela flutuante (botão direito → "Janela flutuante").
  const floatInfo = () =>
    b.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .filter((w) => w.getTitle().includes('janela flutuante'))
        .map((w) => ({
          bounds: w.getBounds(),
          top: w.isAlwaysOnTop(),
          taskbar: !w.isVisible() ? null : true,
        })),
    );
  await sv.click({ button: 'right', position: { x: 80, y: 80 } });
  const floatEvent = b.app.waitForEvent('window', { timeout: 8_000 });
  const streamBefore = await rectOf(card(b.win, 'Alice'));
  await startSampler(b.win, '[data-testid="member-card"][aria-label="Alice"]', 2_000);
  await b.win.getByTestId('menu-float').click();
  const fw = await floatEvent;
  await fw.getByTestId('float-root').waitFor({ timeout: 5_000 });
  let fi = await floatInfo();
  check('janela flutuante abre (uma só) e fica sempre por cima', fi.length === 1 && fi[0].top);
  await card(b.win, 'Alice').getByTestId('badge-watching').waitFor({ timeout: 5_000 });
  check('a carta volta a ficar em pé com o selo "assistindo"', true);
  await b.win
    .locator('[data-testid="member-card"][aria-label="Alice"][data-face="carta"]')
    .waitFor({ timeout: 5_000 });
  await b.win.waitForTimeout(250);
  {
    const r = analyzeTurn(await b.win.evaluate(() => window.__tfSamples), {
      from: streamBefore,
      to: await rectOf(card(b.win, 'Alice')),
      dur: 750,
      startFace: 'back',
      endFace: 'front',
    });
    check('a tela volta a ser carta num movimento só de 0,75 s', r.ok, r.why);
  }
  const floatFrames = await fw
    .waitForFunction(
      () => {
        const v = document.querySelector('.float-video');
        return v && v.videoWidth > 0 && v.getVideoPlaybackQuality().totalVideoFrames > 5;
      },
      null,
      { timeout: 10_000 },
    )
    .then(() => true)
    .catch(() => false);
  check('a imagem do amigo passa na janela flutuante', floatFrames);
  // Formato da imagem: a altura acompanha (1280×720 → 16:9).
  await b.win.waitForTimeout(600);
  fi = await floatInfo();
  const vr = await fw.evaluate(() => {
    const v = document.querySelector('.float-video');
    return v.videoWidth / v.videoHeight;
  });
  const r0 = fi[0].bounds.width / fi[0].bounds.height;
  check(
    'a janela tem o formato da imagem (sem esticar)',
    Math.abs(r0 - vr) < 0.03,
    `janela ${r0.toFixed(3)} · imagem ${vr.toFixed(3)}`,
  );
  // Arrastar pelo meio move a janela.
  const fb = fi[0].bounds;
  await fw.mouse.move(fb.width / 2, fb.height / 2 + 20);
  await fw.mouse.down();
  await fw.mouse.move(fb.width / 2 - 120, fb.height / 2 - 40, { steps: 8 });
  await fw.mouse.up();
  await b.win.waitForTimeout(400);
  const moved1 = (await floatInfo())[0].bounds;
  check(
    'arrastar pelo meio move a janela',
    moved1.x !== fb.x || moved1.y !== fb.y,
    `${fb.x},${fb.y} → ${moved1.x},${moved1.y}`,
  );
  // Cantinho: muda o tamanho mantendo o formato.
  await fw.mouse.move(moved1.width / 2, moved1.height / 2);
  await fw.waitForTimeout(250);
  await fw.mouse.move(moved1.width - 5, moved1.height - 5);
  await fw.mouse.down();
  await fw.mouse.move(moved1.width + 115, moved1.height + 60, { steps: 8 });
  await fw.mouse.up();
  await b.win.waitForTimeout(400);
  const sized = (await floatInfo())[0].bounds;
  let lastFloat = sized;
  check(
    'o cantinho aumenta a janela sem esticar a imagem',
    sized.width > moved1.width && Math.abs(sized.width / sized.height - vr) < 0.03,
    `${moved1.width}×${moved1.height} → ${sized.width}×${sized.height}`,
  );
  // 0.5.3: a flutuante não encaixa mais — arrastar até a borda só move (sem prévia, mesmo tamanho).
  {
    // Encosta a janela perto da borda esquerda e arrasta um pouco além dela.
    await b.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.getTitle().includes('janela flutuante'))
        ?.setPosition(40, 200),
    );
    await b.win.waitForTimeout(300);
    await fw.mouse.move(sized.width / 2, sized.height / 2);
    await fw.mouse.down();
    await fw.mouse.move(sized.width / 2 - 60, sized.height / 2, { steps: 4 });
    await fw.mouse.up();
    await b.win.waitForTimeout(400);
    const edge = (await floatInfo())[0].bounds;
    const previews = await b.app.evaluate(
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().filter((w) => w.getTitle().includes('encaixe')).length,
    );
    check(
      'flutuante: arrastar até a borda não encaixa (mesmo tamanho, sem prévia)',
      previews === 0 && edge.width === sized.width && edge.height === sized.height,
      `${edge.width}×${edge.height}`,
    );
    lastFloat = edge;
  }
  // Botão direito na janelinha: menu com volumes e transparência.
  await fw.mouse.click(60, 80, { button: 'right' });
  const fmenu = fw.getByTestId('float-menu');
  await fmenu.waitFor({ timeout: 3_000 });
  check(
    'botão direito na janelinha: volumes e transparência',
    (await fmenu.getByRole('slider').count()) === 3,
  );
  await fmenu.getByRole('slider', { name: 'Transparência' }).fill('70');
  check(
    'transparência fica lembrada',
    await b.win.evaluate(
      () => JSON.parse(localStorage.getItem('tf.float') ?? '{}').opacity === 0.7,
    ),
  );
  await fw.waitForTimeout(400);
  await fw.screenshot({ path: join(shotsDir, 'janela-flutuante.png') });
  await fw.keyboard.press('Escape');
  // Janela principal minimizada: a imagem continua passando.
  await b.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => !w.getTitle().includes('janela flutuante'))
      ?.minimize(),
  );
  const q0 = await fw.evaluate(
    () => document.querySelector('.float-video').getVideoPlaybackQuality().totalVideoFrames,
  );
  await fw.waitForTimeout(1_500);
  const q1 = await fw.evaluate(
    () => document.querySelector('.float-video').getVideoPlaybackQuality().totalVideoFrames,
  );
  check('com o app minimizado a janelinha continua mostrando', q1 > q0, `${q0} → ${q1}`);
  await b.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => !w.getTitle().includes('janela flutuante'))
      ?.restore(),
  );
  // O X traz de volta para o app (continua assistindo).
  await fw.mouse.move(sized.width / 2, sized.height / 2);
  await fw.getByTestId('float-close').click();
  await b.win
    .locator('[data-testid="member-card"][aria-label="Alice"][data-face="tela"]')
    .waitFor({ timeout: 5_000 });
  check(
    'X da janelinha: a tela volta para o app e continua assistindo',
    (await floatInfo()).length === 0,
  );
  // Abre de novo: lembra lugar e tamanho.
  await sv.click({ button: 'right', position: { x: 80, y: 80 } });
  const floatEvent2 = b.app.waitForEvent('window', { timeout: 8_000 });
  await b.win.getByTestId('menu-float').click();
  const fw2 = await floatEvent2;
  await fw2.getByTestId('float-root').waitFor({ timeout: 5_000 });
  const again = (await floatInfo())[0].bounds;
  check(
    'abrindo de novo, lembra lugar e tamanho',
    again.x === lastFloat.x && again.y === lastFloat.y && again.width === lastFloat.width,
    JSON.stringify([lastFloat, again]),
  );
  // Clique duplo volta para o app.
  await fw2.mouse.dblclick(again.width / 2, again.height / 2 + 20);
  await b.win
    .locator('[data-testid="member-card"][aria-label="Alice"][data-face="tela"]')
    .waitFor({ timeout: 5_000 });
  check('clique duplo na janelinha volta para o app', (await floatInfo()).length === 0);
  // ── 0.5.3: Tela separada (janela comum do Windows, uma por transmissão) ──
  {
    const sepInfo = () =>
      b.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .filter((w) => w.getTitle() === 'Alice — Trickster')
          .map((w) => ({
            maximizable: w.isMaximizable(),
            minimizable: w.isMinimizable(),
            resizable: w.isResizable(),
            onTop: w.isAlwaysOnTop(),
            maximized: w.isMaximized(),
            bounds: w.getBounds(),
          })),
      );
    await sv.click({ button: 'right', position: { x: 80, y: 80 } });
    const sepEvent = b.app.waitForEvent('window', { timeout: 8_000 });
    await b.win.getByTestId('menu-separate').click();
    const sw = await sepEvent;
    await sw.getByTestId('separate-window').waitFor({ timeout: 5_000 });
    await b.win
      .locator('[data-testid="member-card"][aria-label="Alice"][data-face="carta"]')
      .waitFor({ timeout: 5_000 });
    const si = await sepInfo();
    check(
      'Tela separada: janela comum (maximizar, minimizar, tamanho livre, não fica por cima)',
      si.length === 1 && si[0].maximizable && si[0].minimizable && si[0].resizable && !si[0].onTop,
      JSON.stringify(si[0] ?? null),
    );
    const s0 = await sw.evaluate(
      () => document.querySelector('video')?.getVideoPlaybackQuality().totalVideoFrames ?? 0,
    );
    await sw.waitForTimeout(1_200);
    const s1 = await sw.evaluate(
      () => document.querySelector('video')?.getVideoPlaybackQuality().totalVideoFrames ?? 0,
    );
    check('Tela separada mostra a transmissão', s1 > s0, `${s0} → ${s1}`);
    // Botão direito dentro dela: o menu abre na própria janela.
    await sw.getByTestId('stream-video').click({ button: 'right', position: { x: 60, y: 60 } });
    check(
      'Tela separada: botão direito abre o menu dentro dela (com "Voltar para o app")',
      (await sw.getByTestId('menu-back').count()) === 1,
    );
    await sw.keyboard.press('Escape');
    // Muda lugar e tamanho e fecha pelo X: volta para a mesa.
    // (Maximizar de verdade precisa do Windows; aqui o teste confere lugar e tamanho.)
    await b.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.getTitle() === 'Alice — Trickster')
        ?.setBounds({ x: 100, y: 120, width: 800, height: 500 }),
    );
    await b.win.waitForTimeout(500);
    await b.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.getTitle() === 'Alice — Trickster')
        ?.close(),
    );
    const sepBack = await b.win
      .locator('[data-testid="member-card"][aria-label="Alice"][data-face="tela"]')
      .waitFor({ timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    check('fechar a Tela separada pelo X: a tela volta para a mesa', sepBack);
    // Abre de novo: volta maximizada (lembrou).
    await sv.click({ button: 'right', position: { x: 80, y: 80 } });
    const sepEvent2 = b.app.waitForEvent('window', { timeout: 8_000 });
    await b.win.getByTestId('menu-separate').click();
    const sw2 = await sepEvent2;
    await sw2.getByTestId('separate-window').waitFor({ timeout: 5_000 });
    await b.win.waitForTimeout(400);
    const si2 = await sepInfo();
    const b2 = si2[0]?.bounds;
    check(
      'abrindo de novo, a Tela separada lembra lugar e tamanho',
      b2?.x === 100 && b2?.y === 120 && b2?.width === 800 && b2?.height === 500,
      JSON.stringify(b2 ?? null),
    );
    await shot(b.app, join(shotsDir, 'tela-separada.png'));
    await sw2.getByTestId('stream-video').click({ button: 'right', position: { x: 60, y: 60 } });
    await sw2.getByTestId('menu-back').click();
    await b.win
      .locator('[data-testid="member-card"][aria-label="Alice"][data-face="tela"]')
      .waitFor({ timeout: 5_000 });
    check('"Voltar para o app" fecha a Tela separada', (await sepInfo()).length === 0);
  }

  // Aberta enquanto o amigo para de transmitir: fecha junto.
  await sv.click({ button: 'right', position: { x: 80, y: 80 } });
  const floatEvent3 = b.app.waitForEvent('window', { timeout: 8_000 });
  await b.win.getByTestId('menu-float').click();
  await (await floatEvent3).getByTestId('float-root').waitFor({ timeout: 5_000 });

  const miniBefore = await rectOf(a.win.locator('.my-share-mini'));
  await startSampler(a.win, '[data-testid="member-card"][aria-label="Alice"]', 2_200);
  const recBack = await recordFrames(a.win, 'anim-voltar');
  await a.win.getByTestId('btn-stop-share').click();
  await card(a.win, 'Alice').waitFor({ timeout: 5_000 });
  await a.win
    .locator('[data-testid="member-card"][aria-label="Alice"][data-face="carta"]')
    .waitFor({ timeout: 5_000 });
  await a.win.waitForTimeout(250);
  await recBack();
  {
    const r = analyzeTurn(await a.win.evaluate(() => window.__tfSamples), {
      from: miniBefore,
      to: await rectOf(card(a.win, 'Alice')),
      dur: 850,
      startFace: 'back',
      endFace: 'front',
    });
    check('parar de transmitir: a miniatura volta para a mesa virando carta', r.ok, r.why);
  }
  await b.win
    .locator('[data-testid="member-card"][aria-label="Alice"][data-face="carta"]')
    .waitFor({ timeout: 8_000 });
  await b.win.waitForTimeout(500);
  check(
    'parar a transmissão fecha a janela flutuante e a tela do outro lado',
    (await floatInfo()).length === 0 && (await b.win.getByTestId('stream-view').count()) === 0,
  );

  // ── 0.5.0 (Etapa 5.14): chat da sala entre as duas cópias ──────────────────
  const openChat = async (win) => {
    if ((await win.getByTestId('tab-chat').count()) > 0) await win.getByTestId('tab-chat').click();
    else await win.getByTestId('rail-chat').click();
    await win.getByTestId('chat-panel').waitFor({ timeout: 5_000 });
  };
  await openChat(a.win);
  await openChat(b.win);
  // Alice escreve marcando o Lucas pela lista do @.
  const chAIn = a.win.getByTestId('chat-input');
  await chAIn.click();
  await a.win.keyboard.type('oi @Lu');
  await a.win.getByTestId('chat-mention-list').waitFor({ timeout: 3_000 });
  await a.win.keyboard.press('Enter');
  await a.win.keyboard.type('tudo certo?');
  await a.win.keyboard.press('Shift+Enter');
  await a.win.keyboard.type('segunda linha');
  await a.win.keyboard.press('Enter');
  const chT0 = Date.now();
  const chSaw = await b.win
    .locator('[data-testid="chat-msg"]', { hasText: 'tudo certo?' })
    .first()
    .waitFor({ timeout: 8_000 })
    .then(() => true)
    .catch((e) => String(e).split('\n')[0]);
  check(
    'chat: a mensagem chega na outra cópia',
    chSaw === true,
    chSaw === true ? `${Date.now() - chT0} ms` : chSaw,
  );
  check(
    'chat: marcação com @ fica destacada para quem foi marcado',
    (await b.win.locator('.chat-msg.for-me .chat-mention.me').count()) === 1,
  );
  check(
    'chat: Shift+Enter pula linha (a mensagem chega com 2 linhas)',
    (await b.win.locator('.chat-msg .chat-text').first().innerText()).includes('\nsegunda linha'),
  );
  // Lucas digitando aparece para o Alice.
  const chBIn = b.win.getByTestId('chat-input');
  await chBIn.click();
  await b.win.keyboard.type('pensando');
  const chTyping = await a.win
    .getByText('Lucas está digitando…')
    .waitFor({ timeout: 4_000 })
    .then(() => true)
    .catch(() => false);
  check('chat: "Lucas está digitando…" aparece para o outro', chTyping);
  await chBIn.fill('');
  // Lucas responde citando e reage com 👍 (busca em português no seletor).
  const chFirst = b.win.locator('[data-testid="chat-msg"]').first();
  await chFirst.hover();
  await chFirst.getByTestId('chat-reply-btn').click();
  await b.win.getByTestId('chat-replying').waitFor({ timeout: 3_000 });
  await b.win.keyboard.type('bora!');
  await b.win.keyboard.press('Enter');
  const chQuoted = await a.win
    .locator('[data-testid="chat-msg"]', { hasText: 'bora!' })
    .locator('.chat-quote')
    .waitFor({ timeout: 6_000 })
    .then(() => true)
    .catch(() => false);
  check('chat: resposta chega com a citação', chQuoted);
  await chFirst.hover();
  await chFirst.getByTestId('chat-react-btn').click();
  const emojiBox = b.win.getByTestId('emoji-picker');
  await emojiBox.waitFor({ timeout: 4_000 });
  await emojiBox.getByRole('textbox').fill('polegar para cima');
  await emojiBox.getByRole('button', { name: '👍', exact: true }).click();
  const chReacted = await a.win
    .locator('[data-testid="chat-msg"]')
    .first()
    .getByTestId('chat-reaction')
    .waitFor({ timeout: 6_000 })
    .then(() => true)
    .catch(() => false);
  check('chat: reação com emoji aparece para os dois', chReacted);
  await shot(a.app, join(shotsDir, 'chat-a.png'));
  // Imagem: Lucas manda uma foto (clipe); aparece dentro do chat dos dois.
  await b.win
    .getByTestId('chat-file-input')
    .setInputFiles({ name: 'meme.png', mimeType: 'image/png', buffer: png });
  await b.win.getByTestId('chat-chip').waitFor({ timeout: 3_000 });
  await b.win.getByTestId('chat-send').click();
  const chImgOk = async (win) =>
    win
      .waitForFunction(
        () => {
          const img = document.querySelector('[data-testid="chat-image"] img');
          return img && img.complete && img.naturalWidth > 0;
        },
        null,
        { timeout: 10_000 },
      )
      .then(() => true)
      .catch(() => false);
  check('chat: imagem aparece no chat do dono (pasta da sala)', await chImgOk(a.win));
  check('chat: imagem aparece no chat de quem mandou (baixada do dono)', await chImgOk(b.win));
  // Arquivo comum: Alice manda um PDF; Lucas clica em "Salvar" → vai para Downloads.
  const chPdf = Buffer.from('%PDF-1.4\n% teste do Trickster\n', 'utf8');
  await a.win
    .getByTestId('chat-file-input')
    .setInputFiles({ name: 'notas.pdf', mimeType: 'application/pdf', buffer: chPdf });
  await a.win.getByTestId('chat-send').click();
  const chFileCard = b.win.getByTestId('chat-file');
  const chCardOk = await chFileCard
    .waitFor({ timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  check('chat: arquivo comum chega como cartãozinho com "Salvar"', chCardOk);
  const chDownloads = await b.app.evaluate(({ app: x }) => x.getPath('downloads'));
  if (chDownloads !== join(testRoot, 'downloads')) throw new Error('Pasta de teste inesperada');
  if (chCardOk) {
    await chFileCard.getByTestId('chat-file-save').click();
    await b.win
      .getByTestId('small-toast')
      .waitFor({ timeout: 8_000 })
      .catch(() => {});
  }
  const chSavedPdf = (() => {
    try {
      return readFileSync(join(chDownloads, 'notas.pdf'));
    } catch {
      return null;
    }
  })();
  check(
    '"Salvar" põe o arquivo em Downloads (igual ao original)',
    chSavedPdf !== null && chSavedPdf.equals(chPdf),
  );

  // Programa é recusado antes de sair do PC.
  await a.win.getByTestId('chat-file-input').setInputFiles({
    name: 'setup.exe',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('MZ'),
  });
  check(
    'chat: programa (.exe) é recusado com aviso',
    await a.win
      .getByText(/Programas e scripts não podem/)
      .waitFor({ timeout: 3_000 })
      .then(() => true)
      .catch(() => false),
  );
  check(
    'chat: nada fica anexado depois do .exe',
    (await a.win.getByTestId('chat-chip').count()) === 0,
  );
  // Editar e apagar a própria mensagem.
  const chMineId = await a.win
    .locator('[data-testid="chat-msg"]', { hasText: 'segunda linha' })
    .first()
    .getAttribute('data-id');
  const chMine = a.win.locator(`[data-testid="chat-msg"][data-id="${chMineId}"]`);
  await chMine.hover();
  await chMine.getByTestId('chat-edit-btn').click();
  await chMine.getByTestId('chat-edit-box').fill('oi @Lucas, tudo certo mesmo?');
  await chMine.getByTestId('chat-edit-box').press('Enter');
  const chEdited = await b.win
    .locator('[data-testid="chat-msg"]', { hasText: 'tudo certo mesmo?' })
    .getByText('(editada)')
    .waitFor({ timeout: 6_000 })
    .then(() => true)
    .catch(() => false);
  check('chat: mensagem editada aparece como "(editada)" para o outro', chEdited);
  const chPdfMsg = a.win.locator('[data-testid="chat-msg"]', {
    has: a.win.getByTestId('chat-file'),
  });
  await chPdfMsg.hover();
  await chPdfMsg.getByTestId('chat-delete-btn').click();
  await chPdfMsg.getByTestId('chat-delete-yes').click();
  const chDeleted = await b.win
    .getByText('Mensagem apagada')
    .waitFor({ timeout: 6_000 })
    .then(() => true)
    .catch(() => false);
  check('chat: mensagem apagada some para todos ("Mensagem apagada")', chDeleted);
  // Não lidas: Alice olha a Rede; Lucas escreve → número na aba Chat.
  await a.win.getByTestId('tab-rede').click();
  await chBIn.click();
  await b.win.keyboard.type('olha https://example.com');
  await b.win.keyboard.press('Enter');
  const chBadge = await a.win
    .getByTestId('chat-unread')
    .waitFor({ timeout: 6_000 })
    .then(async () => (await a.win.getByTestId('chat-unread').textContent()) === '1')
    .catch(() => false);
  check('chat: mensagem nova sem olhar o chat → número na aba', chBadge);
  await a.win.getByTestId('tab-chat').click();
  check(
    'chat: abrir o chat zera as não lidas',
    await a.win
      .getByTestId('chat-unread')
      .waitFor({ state: 'detached', timeout: 3_000 })
      .then(() => true)
      .catch(() => false),
  );
  // Link pede confirmação (não abre o navegador aqui: cancela).
  await a.win.getByRole('link', { name: 'https://example.com' }).click();
  check(
    'chat: link pede confirmação antes de abrir no navegador',
    (await a.win.getByTestId('chat-link-url').textContent()) === 'https://example.com',
  );
  await a.win.getByRole('button', { name: 'Cancelar' }).click();
  // Sinal de conexão do Lucas (medido pelo app dele) chega para o Alice.
  const chSignal = await a.win
    .waitForFunction(
      () => Number(document.querySelector('[data-testid="signal-Lucas"]')?.dataset.level ?? 0) > 0,
      null,
      { timeout: 12_000 },
    )
    .then(() => true)
    .catch(() => false);
  check('sinal de conexão: aparece ao lado do Lucas (medido)', chSignal);
  await shot(b.app, join(shotsDir, 'chat-b.png'));
  // Quem entra depois vê as mensagens anteriores: Lucas sai e volta.
  const chMsgCount = await a.win.locator('[data-testid="chat-msg"]').count();
  await b.win.getByRole('button', { name: 'Sair da sala' }).click();
  await b.win.getByRole('button', { name: /Sala do Alice/ }).waitFor({ timeout: 8_000 });
  check('saiu da sala: o chat some', (await b.win.getByTestId('chat-panel').count()) === 0);
  await b.win.getByRole('button', { name: /Sala do Alice/ }).click();
  await b.win
    .getByTestId('chat-panel')
    .waitFor({ timeout: 8_000 })
    .catch(() => {});
  if ((await b.win.getByTestId('chat-panel').count()) === 0) await openChat(b.win);
  const chHistory = await b.win
    .waitForFunction(
      (n) => document.querySelectorAll('[data-testid="chat-msg"]').length === n,
      chMsgCount,
      { timeout: 8_000 },
    )
    .then(() => true)
    .catch(() => false);
  check(
    `voltou para a sala: vê as ${chMsgCount} mensagens anteriores`,
    chHistory,
    String(chMsgCount),
  );

  await a.win.getByRole('button', { name: 'Fechar sala' }).click();
  await b.win.getByText('O dono fechou a sala.').waitFor({ timeout: 8_000 });
  check('dono fecha → participante recebe o aviso', true);
  await b.win.waitForTimeout(800);
  check('aviso aparece no meio da tela', await b.win.locator('.notice').isVisible());
  check(
    'sala fechada some da lista',
    (await b.win.getByRole('button', { name: /Sala do Alice/ }).count()) === 0,
  );
  await b.win.waitForTimeout(350);
  await shot(b.app, join(shotsDir, 'sala-fechada.png'));
  check(
    'sala fechada: o chat some do outro lado',
    (await b.win.getByTestId('chat-panel').count()) === 0,
  );

  // 0.5.0: "Nome da minha sala" no Perfil → a próxima sala já abre com ele.
  await a.win.getByTestId('open-profile').click();
  await a.win.getByTestId('room-name-default').fill('Cinema do Alice');
  await a.win.getByTestId('profile-editor').getByRole('button', { name: 'Salvar' }).click();
  await a.win.getByTestId('profile-editor').getByText('Salvo.').waitFor({ timeout: 5_000 });
  await closeSettings(a.win);
  await a.win.getByRole('button', { name: 'Criar sala' }).first().click();
  check(
    'nome da minha sala: a sala nova já abre com ele (e aparece assim para o amigo)',
    await b.win
      .getByRole('button', { name: /Cinema do Alice/ })
      .waitFor({ timeout: 8_000 })
      .then(() => true)
      .catch(() => false),
  );
  await a.win.getByRole('button', { name: 'Fechar sala' }).click();
  await b.win
    .getByRole('button', { name: /Cinema do Alice/ })
    .waitFor({ state: 'detached', timeout: 10_000 })
    .catch(() => {});

  // Configurações → Som: o medidor mexe com o microfone (fora de sala também).
  await openSettings(b.win, 'som');
  await b.win.getByTestId('sound-settings').waitFor({ timeout: 5_000 });
  const moved = await b.win
    .waitForFunction(
      () => {
        const fill = document.querySelector('[data-testid="mic-meter"] .meter-fill');
        return fill && parseFloat(fill.style.width) > 20;
      },
      null,
      { timeout: 6_000 },
    )
    .then(() => true)
    .catch(() => false);
  check('Configurações: medidor do microfone mexe', moved);
  await b.win.waitForTimeout(350);
  await shot(b.app, join(shotsDir, 'config-som.png'));
  const wavs = await b.win.evaluate(() =>
    (window.__played ?? []).map((n) => n.replace(/-[A-Za-z0-9_]+\.wav$/, '')),
  );
  check(
    'sons do programa tocam (clique, entrou, transmitir…)',
    ['clique', 'entrou', 'transmitir', 'saiu', 'fechar-janela'].every((n) => wavs.includes(n)),
    [...new Set(wavs)].join(', '),
  );
} catch (err) {
  check('erro no teste de duas cópias', false, String(err));
  await shot(a.app, join(shotsDir, 'erro-a.png')).catch(() => {});
  await shot(b.app, join(shotsDir, 'erro-b.png')).catch(() => {});
} finally {
  await a.app.close();
  await b.app.close();
}

// ── Etapa 5-Fantasma: fechar pelo X com a sala aberta encerra o programa de verdade ──
const electronBin = createRequire(import.meta.url)('electron');
/** Espera um processo terminar (ou desiste depois de ms). */
const exited = (proc, ms) =>
  new Promise((resolve) => {
    if (proc.exitCode !== null) return resolve(true);
    const t = setTimeout(() => resolve(false), ms);
    proc.once('exit', () => {
      clearTimeout(t);
      resolve(true);
    });
  });
const c = await run(['--perfil=sala-a'], { ...netEnv(47_811, 47_812), ...audioEnv }, fakeMedia);
const d = await run(['--perfil=sala-b'], { ...netEnv(47_812, 47_811), ...audioEnv }, fakeMedia);
let cClosed = false;
try {
  await c.win.getByTestId('home-create').click();
  await c.win.getByRole('heading', { name: 'Cinema do Alice' }).waitFor({ timeout: 8_000 });
  await d.win.getByRole('button', { name: /Cinema do Alice/ }).waitFor({ timeout: 10_000 });

  // Abrir de novo o mesmo perfil não cria outra cópia: a nova sai e a janela antiga aparece.
  const again = spawn(electronBin, [appDir, '--no-sandbox', '--perfil=sala-a'], {
    env: { ...process.env, ELECTRON_RENDERER_URL: '', ...netEnv(47_811, 47_812) },
    stdio: 'ignore',
  });
  const againGone = await exited(again, 8_000);
  if (!againGone) again.kill();
  const windowsC = await c.app.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
  );
  check('abrir de novo não cria outra cópia (só traz a janela)', againGone && windowsC === 1);

  // Fecha pelo "X" da janela (como a pessoa faz), com a sala aberta.
  const proc = c.app.process();
  await c.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  cClosed = await exited(proc, 6_000);
  check('fechar pelo X com sala aberta encerra o programa de verdade', cClosed);
  const gone = await d.win
    .getByRole('button', { name: /Cinema do Alice/ })
    .waitFor({ state: 'detached', timeout: 12_000 })
    .then(() => true)
    .catch(() => false);
  check('a sala some da lista do amigo (sem sala fantasma)', gone);
} catch (err) {
  check('erro no teste de fechar o programa', false, String(err));
} finally {
  if (!cClosed) c.app.process().kill();
  await d.app.close();
}

const failed = results.filter((r) => !r.ok);
console.info(`\n${results.length - failed.length}/${results.length} verificações passaram.`);
process.exit(failed.length ? 1 : 0);
