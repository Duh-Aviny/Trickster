// Inicialização real do Electron, sem capturar a tela ou usar dispositivos do usuário.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';

const temp = mkdtempSync(join(tmpdir(), 'trickster-start-'));
const desktop = resolve('apps/desktop');
const { version } = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));
let app;
try {
  app = await electron.launch({
    args: [desktop, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: {
      ...process.env,
      ELECTRON_RENDERER_URL: '',
      TF_TEST_ROOT: temp,
      TF_NET_IP: '127.0.0.1',
      TF_DISCOVERY_LISTEN: '47891',
      TF_DISCOVERY_SEND: '47892',
      TF_PROFILE_PORT: '0',
      TF_FAKE_WINDOWS: '1',
      TF_FAKE_INPUT: '1',
      TF_FAKE_APP_AUDIO: '1',
    },
    timeout: 30000,
  });
  const win = await app.firstWindow();
  win.setDefaultTimeout(12000);
  await win.getByRole('heading', { name: 'Bem-vindo ao Trickster' }).waitFor();
  assert.equal(await app.evaluate(({ app: a }) => a.getPath('downloads')), join(temp, 'downloads'));
  assert.equal(await app.evaluate(({ app: a }) => a.getPath('userData')), join(temp, 'userData'));
  await win.getByLabel('Seu nome').fill('Alice');
  await win.getByRole('button', { name: 'Continuar' }).click();
  await win.getByRole('button', { name: 'Ajustes', exact: true }).click();
  await win.getByTestId('settings-tab-sobre').click();
  await win.getByTestId('check-updates').click();
  assert.equal(await win.getByTestId('app-version').textContent(), version);
  await win.getByTestId('settings-close').click();
  await win.getByTestId('home-create').click();
  await win.getByRole('heading', { name: 'Sala do Alice' }).waitFor();
  await win.getByTestId('member-card').first().waitFor();
  console.info('OK — Trickster ' + version + ' abriu, mostrou os ajustes e criou uma sala local.');
} finally {
  await app?.close();
  rmSync(temp, { recursive: true, force: true, maxRetries: 4 });
}
