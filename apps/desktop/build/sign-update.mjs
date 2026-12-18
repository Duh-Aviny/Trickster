/**
 * Carimba um instalador (0.4.10): cria `<instalador>.sig` com versão, tamanho, SHA-256 e a
 * assinatura Ed25519, usando a chave privada da pasta `.chave-atualizacao` (fora do
 * repositório). Sem a chave, avisa e não carimba (esse instalador funciona, mas não pode ser
 * entregue pelo botão "Atualizar" dos amigos).
 *
 * Uso: node build/sign-update.mjs <instalador.exe> <versão> [chave-privada.pem]
 * O texto assinado precisa ser IGUAL ao de src/main/update/signature.ts (o teste confere).
 */
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [file, version, keyArg] = process.argv.slice(2);
if (!file || !version || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) {
  console.error('Uso: node build/sign-update.mjs <instalador.exe> <versão> [chave.pem]');
  process.exit(1);
}
const keyPath = keyArg
  ? resolve(keyArg)
  : (process.env.TF_UPDATE_KEY ??
    join(here, '..', '..', '..', '.chave-atualizacao', 'chave-privada.pem'));
if (!existsSync(keyPath)) {
  console.warn(`  ! sem a chave (${keyPath}): instalador NÃO carimbado`);
  process.exit(0);
}

const size = statSync(file).size;
const hash = createHash('sha256');
await new Promise((ok, fail) => {
  createReadStream(file)
    .on('data', (c) => hash.update(c))
    .on('end', ok)
    .on('error', fail);
});
const sha256 = hash.digest('hex');
const message = Buffer.from(`tf-update-1|trickster|${version}|${size}|${sha256}`, 'utf8');
const signature = sign(null, message, createPrivateKey(readFileSync(keyPath))).toString('base64');
const out = `${file}.sig`;
writeFileSync(
  out,
  `${JSON.stringify({ format: 'tf-update-1', product: 'trickster', version, size, sha256, signature }, null, 2)}\n`,
);
console.info(`  ✓ carimbado: ${out}`);
