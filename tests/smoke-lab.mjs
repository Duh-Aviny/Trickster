/**
 * Teste de fumaça do Laboratório (Linux, tela virtual): xvfb-run -a node tests/smoke-lab.mjs
 * Confere que a interface abre com os 8 testes, que o IPC funciona, que os testes que não
 * dependem do Windows rodam (5 e 6) e que o relatório é gravado.
 */
import { _electron as electron } from 'playwright-core';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shots = join(root, 'tests/artifacts');
mkdirSync(shots, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.info(`${ok ? '✔' : '✘'} ${name}${detail ? ` — ${detail}` : ''}`);
};

if (process.platform !== 'linux') throw new Error('Execute no Linux com uma tela virtual.');
const testRoot = mkdtempSync(join(tmpdir(), 'trickster-lab-'));
process.env.TF_TEST_ROOT = testRoot;
process.on('exit', () => rmSync(testRoot, { recursive: true, force: true, maxRetries: 3 }));
const app = await electron.launch({
  args: [join(root, 'apps/lab'), '--no-sandbox'],
  env: { ...process.env, ELECTRON_RENDERER_URL: '' },
  timeout: 30_000,
});
const shot = async (file) => {
  const png = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'),
  );
  writeFileSync(join(shots, file), Buffer.from(png, 'base64'));
};

try {
  const win = await app.firstWindow();
  await win.getByRole('heading', { name: 'Trickster — Laboratório' }).waitFor({ timeout: 15_000 });
  check('laboratório abre', true);
  check('5 ferramentas', (await win.locator('section.card.tool').count()) === 5);
  await win.locator('details.old-tests summary').click();
  const cards = await win.locator('details.old-tests section.card').count();
  check('8 testes na tela', cards === 8, String(cards));
  await win.getByTestId('env').waitFor({ timeout: 10_000 });
  const env = await win.getByTestId('env').textContent();
  check('informações do ambiente via IPC', /Electron 45/.test(env ?? ''), env ?? '');

  const iso = await win.evaluate(() => ({
    require: typeof globalThis.require,
    process: typeof globalThis.process,
    lab: Object.keys(window.lab ?? {}).sort(),
  }));
  check(
    'interface sem Node; ponte só com call/onEvent',
    iso.require === 'undefined' && iso.process === 'undefined' && iso.lab.join() === 'call,onEvent',
    JSON.stringify(iso),
  );

  const bad = await win.evaluate(() =>
    window.lab.call('lab:audio-capture', { mode: 'x', pids: [], seconds: 1, file: '../a.wav' }),
  );
  check('IPC recusa pedido inválido', bad.ok === false, bad.error);
  const unknown = await win.evaluate(() =>
    window.lab.call('fs:read').then(
      () => 'respondeu',
      (e) => String(e),
    ),
  );
  check('canal desconhecido não tem quem responda', /No handler registered/.test(unknown), unknown);

  // Teste 6 (Radmin): no Linux não há Radmin → deve registrar "não encontrado".
  await win.locator('#t6').getByRole('button', { name: 'Rodar teste' }).click();
  await win.waitForFunction(
    () =>
      !document.querySelector('[data-testid="t6-status"]')?.textContent?.includes('Rodando') &&
      !document.querySelector('[data-testid="t6-status"]')?.textContent?.includes('Ainda'),
    null,
    { timeout: 15_000 },
  );
  const t6 = await win.getByTestId('t6-status').textContent();
  check('teste 6 roda e registra resultado', /Não funcionou|Funcionou/.test(t6 ?? ''), t6 ?? '');

  // Teste 3 (mouse/teclado): no Linux deve dizer que é só Windows, sem quebrar.
  await win.locator('#t3').getByRole('button', { name: 'Rodar teste' }).click();
  await win.waitForTimeout(1500);
  const t3 = await win.getByTestId('t3-status').textContent();
  check(
    'teste 3 fora do Windows: indisponível sem quebrar',
    /Indisponível/.test(t3 ?? ''),
    t3 ?? '',
  );

  // Teste 5 (tela + codificação): roda de verdade no Linux.
  await win
    .locator('#t5')
    .getByRole('button', { name: /Rodar teste/ })
    .click();
  await win.waitForFunction(
    () => {
      const t = document.querySelector('[data-testid="t5-status"]')?.textContent ?? '';
      return !t.includes('Rodando') && !t.includes('Ainda');
    },
    null,
    { timeout: 40_000 },
  );
  const t5 = await win.getByTestId('t5-status').textContent();
  const t5sum = await win
    .locator('#t5 .summary')
    .textContent()
    .catch(() => '');
  check('teste 5 capturou a tela e codificou', /Funcionou/.test(t5 ?? ''), `${t5} — ${t5sum}`);
  await shot('laboratorio.png');

  const labDir = await app.evaluate(({ app: a }) => a.getPath('userData'));
  const reportPath = join(labDir, 'laboratorio', 'relatorio.json');
  const ok = existsSync(reportPath);
  const rep = ok ? JSON.parse(readFileSync(reportPath, 'utf8')) : {};
  check(
    'relatório gravado com os testes 3, 5 e 6',
    ok &&
      !!rep.results?.['t5-tela-video'] &&
      !!rep.results?.['t6-radmin'] &&
      !!rep.results?.['t3-mouse-teclado'],
    reportPath,
  );
} catch (err) {
  check('erro inesperado', false, String(err));
} finally {
  await app.close();
}
const failed = results.filter((r) => !r.ok).length;
console.info(`\n${results.length - failed}/${results.length} verificações passaram.`);
process.exit(failed ? 1 : 0);
