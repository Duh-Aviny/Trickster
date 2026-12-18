/**
 * Baixa o binário nativo do koffi para Windows x64 (pacote oficial @koromix/koffi-win32-x64,
 * mesma versão do koffi instalado; integridade verificada pelo npm) e coloca em
 * build/koffi/win32_x64/koffi.node. O electron-builder copia para resources/koffi/,
 * onde o koffi procura automaticamente (process.resourcesPath).
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, '..', 'package.json'));
// O koffi não exporta package.json: localiza pela entrada principal.
const koffiMain = require.resolve('koffi');
const koffiPkg = JSON.parse(readFileSync(join(dirname(koffiMain), 'package.json'), 'utf8'));
const spec = `@koromix/koffi-win32-x64@${koffiPkg.version}`;

const tmp = mkdtempSync(join(tmpdir(), 'koffi-win-'));
try {
  const out = execFileSync(
    process.execPath,
    [process.env.npm_execpath, 'pack', spec, '--silent', '--ignore-scripts'],
    { cwd: tmp, encoding: 'utf8' },
  ).trim();
  const tgz = join(tmp, out.split('\n').pop());
  execFileSync('tar', ['xzf', tgz, '-C', tmp]);
  const dest = join(here, 'koffi', 'win32_x64');
  mkdirSync(dest, { recursive: true });
  copyFileSync(join(tmp, 'package', 'win32_x64', 'koffi.node'), join(dest, 'koffi.node'));
  console.info(
    `• koffi ${koffiPkg.version} (win32_x64) pronto em build/koffi/win32_x64/koffi.node`,
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
