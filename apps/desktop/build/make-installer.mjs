/**
 * Gera o instalador do Windows a partir da pasta release/win-unpacked
 * (criada por `electron-builder --win --dir`), usando o makensis do NSIS.
 * Também gera a versão portátil (.zip) como alternativa.
 *
 * Funciona no Linux sem Wine e também no Windows.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, createWriteStream } from 'node:fs';
import { createRequire } from 'node:module';
import { platform } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// --app-root <pasta>: gera o instalador de outro app do monorepo (ex.: o Laboratório).
const rootArg = process.argv.indexOf('--app-root');
const appRoot =
  rootArg > 0 ? resolve(process.cwd(), process.argv[rootArg + 1]) : resolve(here, '..');
const pkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8'));
const version = pkg.version;
const productName = pkg.productName;
const exeName = `${productName}.exe`;
const inst = pkg.tfInstaller ?? {};
const artifactPrefix = inst.artifactPrefix ?? 'Trickster';
const uninstId = inst.uninstId ?? 'Trickster';
const displayName = inst.displayName ?? productName;
// Pasta de dados em %APPDATA% apagada ao desinstalar (só quem declarar). Precisa ser um nome
// simples de pasta — nunca um caminho — para o desinstalador não poder apagar outra coisa.
const dataDirName = inst.dataDirName ?? null;
if (dataDirName !== null && !/^[A-Za-z0-9 ._-]{3,60}$/.test(dataDirName)) {
  console.error(`tfInstaller.dataDirName inválido: ${JSON.stringify(dataDirName)}`);
  process.exit(1);
}
const iconPath = join(appRoot, 'build', 'icon.ico');
const unpacked = join(appRoot, 'release', 'win-unpacked');
const outDir = join(appRoot, 'release');

if (!existsSync(join(unpacked, exeName))) {
  console.error(
    'release/win-unpacked não encontrado. Rode antes: electron-builder --win --x64 --dir',
  );
  process.exit(1);
}

/**
 * Obtém o NSIS pelo mesmo mecanismo do electron-builder (download do GitHub com
 * verificação de checksum SHA-256; fica em cache depois da primeira vez).
 */
async function findMakensis() {
  if (process.env.MAKENSIS) return { bin: process.env.MAKENSIS, nsisDir: process.env.NSISDIR };
  const require = createRequire(join(appRoot, 'package.json'));
  const { getBinFromUrl } = require('app-builder-lib/out/binDownload');
  const nsisDir = await getBinFromUrl(
    'nsis-3.0.4.1',
    'nsis-3.0.4.1.7z',
    '9877df902530f96357d13a7a31ae2b9df67f48b11ffc9a1700a7c961574ec5fa',
  );
  const bin =
    platform() === 'win32'
      ? join(nsisDir, 'makensis.exe')
      : join(nsisDir, platform() === 'darwin' ? 'mac' : 'linux', 'makensis');
  return existsSync(bin) ? { bin, nsisDir } : null;
}

const nsis = await findMakensis();
if (!nsis) {
  console.error('makensis não encontrado.');
  process.exit(1);
}

const installer = join(outDir, `${artifactPrefix}-Instalador-${version}.exe`);
console.info(`• gerando instalador: ${relative(appRoot, installer)}`);
execFileSync(
  nsis.bin,
  [
    '-V2',
    `-DAPP_VERSION=${version}`,
    `-DAPP_FILES=${join(unpacked, '*')}`,
    `-DOUT_FILE=${installer}`,
    `-DICON=${iconPath}`,
    `-DPRODUCT_NAME=${displayName}`,
    `-DEXE_NAME=${exeName}`,
    `-DINSTALL_DIRNAME=${productName}`,
    `-DUNINST_ID=${uninstId}`,
    ...(dataDirName ? [`-DDATA_DIRNAME=${dataDirName}`] : []),
    join(here, 'installer.nsi'),
  ],
  { stdio: 'inherit', env: { ...process.env, ...(nsis.nsisDir ? { NSISDIR: nsis.nsisDir } : {}) } },
);
console.info(`  ✓ ${(statSync(installer).size / 1024 / 1024).toFixed(1)} MB`);

// 0.4.10: carimbo para o botão "Atualizar" (só o Trickster; precisa da chave do projeto).
if (artifactPrefix === 'Trickster') {
  execFileSync(process.execPath, [join(here, 'sign-update.mjs'), installer, version], {
    stdio: 'inherit',
  });
}

// Versão portátil (.zip) como alternativa.
const zipPath = join(outDir, `${artifactPrefix}-Portatil-${version}.zip`);
console.info(`• gerando versão portátil: ${relative(appRoot, zipPath)}`);
const yazl = await import('yazl').catch(() => null);
if (yazl) {
  const zip = new yazl.ZipFile();
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const rel = `${productName}/${relative(unpacked, full).split('\\').join('/')}`;
      if (statSync(full).isDirectory()) walk(full);
      else zip.addFile(full, rel);
    }
  };
  walk(unpacked);
  await new Promise((resolveZip, reject) => {
    zip.outputStream.pipe(createWriteStream(zipPath)).on('close', resolveZip).on('error', reject);
    zip.end();
  });
  console.info(`  ✓ ${(statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB`);
} else {
  console.warn('  (yazl indisponível — versão portátil não gerada)');
}
