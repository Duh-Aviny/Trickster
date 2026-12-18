/**
 * Fotos da tela da sala em vários tamanhos de tela (0.4.6, Etapa 5.6-Visual-A).
 * Duas cópias na "rede" de mentira: Alice cria a sala e transmite (mesa de som aberta),
 * Lucas entra. Para cada tamanho, uma foto do dono, uma do painel recolhido e uma da
 * janela "Começar a transmitir".
 *
 * Uso (Linux):  xvfb-run -a -s "-screen 0 3840x2200x24" node tests/visual-sizes.mjs
 * Fotos em tests/artifacts/tamanhos/.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(root, 'apps/desktop');
const outDir = join(root, 'tests/artifacts/tamanhos');
mkdirSync(outDir, { recursive: true });

const SIZES = [
  { name: '1366x768', w: 1366, h: 768, scale: 1 },
  { name: '1920x1080', w: 1920, h: 1080, scale: 1 },
  { name: '2560x1440', w: 2560, h: 1440, scale: 1 },
  { name: '4k-zoom150', w: 3840, h: 2160, scale: 1.5 },
  { name: '4k-zoom100', w: 3840, h: 2160, scale: 1 },
  // 0.4.7: janela estreita (metade da tela) — coluna da esquerda vira faixa de ícones.
  { name: 'janela-900x600', w: 900, h: 600, scale: 1, narrow: true },
];

const testRoot = mkdtempSync(join(tmpdir(), 'trickster-layout-'));
process.env.TF_TEST_ROOT = testRoot;
process.on('exit', () => rmSync(testRoot, { recursive: true, force: true, maxRetries: 3 }));

async function launch(profile, listen, send, scale) {
  const app = await electron.launch({
    args: [
      appDir,
      '--no-sandbox',
      '--use-fake-device-for-media-stream',
      `--force-device-scale-factor=${scale}`,
      `--perfil=${profile}`,
    ],
    env: {
      ...process.env,
      ELECTRON_RENDERER_URL: '',
      TF_NET_IP: '127.0.0.1',
      TF_DISCOVERY_LISTEN: String(listen),
      TF_DISCOVERY_SEND: String(send),
      TF_FAKE_APP_AUDIO: '1',
    },
    timeout: 30_000,
  });
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await win.getByLabel('Seu nome').waitFor({ timeout: 10_000 });
  return { app, win };
}

async function shot(app, file) {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    const img = await w.webContents.capturePage();
    return img.toPNG().toString('base64');
  });
  writeFileSync(file, Buffer.from(png, 'base64'));
}

/** Tamanho em pixels de verdade da tela → tamanho da janela (o Electron conta em "pontos"). */
async function resize(app, w, h, scale) {
  await app.evaluate(
    ({ BrowserWindow }, [cw, ch]) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(400, 300);
      win.setPosition(0, 0);
      win.setSize(cw, ch);
    },
    [Math.round(w / scale), Math.round(h / scale)],
  );
}

const report = [];
for (const size of SIZES) {
  const a = await launch('visual-a', 47_861, 47_862, size.scale);
  const b = await launch('visual-b', 47_862, 47_861, size.scale);
  try {
    for (const [p, name] of [
      [a, 'Alice'],
      [b, 'Lucas'],
    ]) {
      await p.win.getByLabel('Seu nome').fill(name);
      await p.win.getByRole('button', { name: 'Continuar' }).click();
      await p.win.getByRole('dialog').waitFor({ state: 'detached', timeout: 5_000 });
    }
    await resize(a.app, size.w, size.h, size.scale);
    await a.win.getByRole('button', { name: /Criar sala/ }).click();
    await b.win.getByRole('button', { name: /Sala do Alice/ }).click();
    await a.win.getByTestId('member-card').nth(1).waitFor({ timeout: 10_000 });

    await a.win.getByRole('button', { name: /Transmitir tela/ }).click();
    const picker = a.win.getByRole('dialog');
    await picker.locator('.picker-item').first().waitFor({ timeout: 10_000 });
    await picker.getByTestId('mixer-row').first().waitFor({ timeout: 6_000 });
    await picker.locator('.picker-item').first().click();
    await a.win.waitForTimeout(500);
    await shot(a.app, join(outDir, `${size.name}-transmitir.png`));
    await picker.getByRole('button', { name: 'Transmitir' }).click();
    await a.win.getByTestId('my-share').waitFor({ timeout: 10_000 });
    await a.win.waitForTimeout(1_500);
    await shot(a.app, join(outDir, `${size.name}-sala.png`));

    // Nada pode sair da tela nem ficar por cima de outra coisa.
    const layout = await a.win.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const over = [...document.querySelectorAll('.my-share, .seat, .right-panel')]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.right > vw + 1 || r.left < -1);
      const bar = document.querySelector('.my-share');
      return {
        cssWidth: vw,
        rootPx: parseFloat(getComputedStyle(document.documentElement).fontSize),
        outside: over.length,
        // Numa linha só: a faixa não é bem mais alta que a miniatura da tela.
        sideRail: document.querySelector('.sidebar')?.getBoundingClientRect().width ?? 0,
        barOneLine: bar
          ? bar.getBoundingClientRect().height <
            (document.querySelector('.my-share-mini')?.getBoundingClientRect().height ?? 0) * 1.6
          : false,
        // As 3 cartas (2 pessoas + lugar livre) lado a lado.
        cardsOneRow:
          new Set(
            [...document.querySelectorAll('.seat')].map((el) => el.getBoundingClientRect().top),
          ).size === 1,
        dpr: window.devicePixelRatio,
      };
    });
    report.push({ size: size.name, narrow: Boolean(size.narrow), ...layout });

    // Borda arrastável: alarga a coluna da esquerda (só em janela larga).
    if (!size.narrow && size.name === '1920x1080') {
      const h = await a.win.getByTestId('resizer-side').boundingBox();
      await a.win.mouse.move(h.x + h.width / 2, h.y + 300);
      await a.win.mouse.down();
      await a.win.mouse.move(h.x + 120, h.y + 300, { steps: 8 });
      await a.win.mouse.up();
      const w = await a.win.evaluate(
        () => document.querySelector('.sidebar').getBoundingClientRect().width,
      );
      report.push({ size: 'arrastar-borda', sideAfterDrag: Math.round(w), ok: w > 380 });
      await shot(a.app, join(outDir, `${size.name}-borda-arrastada.png`));
      await a.win.getByTestId('resizer-side').dblclick();
    }

    if (size.narrow) {
      // Janela estreita: o painel começa recolhido e abre flutuando por cima da sala.
      await a.win.getByTestId('rail-rede').click();
      await a.win.getByTestId('network-list').waitFor({ timeout: 6_000 });
      await a.win.waitForTimeout(300);
      await shot(a.app, join(outDir, `${size.name}-painel-flutuante.png`));
      await a.win.mouse.click(300, 300);
      await a.win.getByTestId('rail-rede').waitFor({ timeout: 3_000 });
    } else {
      await a.win.getByTestId('rp-collapse').click();
      await a.win.waitForTimeout(300);
      await shot(a.app, join(outDir, `${size.name}-recolhido.png`));
    }
  } catch (err) {
    report.push({ size: size.name, error: String(err) });
  } finally {
    await a.app.close().catch(() => {});
    await b.app.close().catch(() => {});
  }
}

console.info(JSON.stringify(report, null, 2));
const bad = report.filter(
  (r) =>
    r.ok === false ||
    (r.size !== 'arrastar-borda' && (r.outside > 0 || !r.barOneLine)) ||
    r.error ||
    (r.size !== 'arrastar-borda' && !r.narrow && !r.cardsOneRow) ||
    (r.narrow && r.sideRail > 80),
);
process.exit(bad.length ? 1 : 0);
