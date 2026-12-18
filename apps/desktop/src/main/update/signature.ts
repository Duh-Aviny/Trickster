/**
 * Carimbo dos instaladores (0.4.10, D-161/D-162).
 *
 * Cada instalador vem com um arquivo `.sig` (JSON pequeno) com versão, tamanho, impressão
 * digital (SHA-256) e a assinatura Ed25519 desses dados. O app só aceita a atualização se a
 * assinatura bater com a CHAVE PÚBLICA abaixo — a chave privada fica só no PC do dono do
 * projeto (pasta `.chave-atualizacao`, fora do repositório) e nunca entra no app.
 *
 * O texto assinado precisa ser IGUAL ao de `build/sign-update.mjs` (o teste confere).
 */
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { z } from 'zod';

export const UPDATE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAWaCQVWqUksYimKsjIVO9Ya80nZvj/GuDEOzG/Xe8+hs=
-----END PUBLIC KEY-----
`;

export const UPDATE_FORMAT = 'tf-update-1';
export const UPDATE_PRODUCT = 'trickster';
/** Maior instalador aceito (o de hoje tem ~104 MB). */
export const UPDATE_MAX_BYTES = 400 * 1024 * 1024;
export const UPDATE_SIG_MAX_BYTES = 4 * 1024;

const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

export const updateSigSchema = z.strictObject({
  format: z.literal(UPDATE_FORMAT),
  product: z.literal(UPDATE_PRODUCT),
  version: z.string().regex(VERSION_RE),
  size: z.number().int().min(1).max(UPDATE_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
});
export type UpdateSig = z.infer<typeof updateSigSchema>;

/** O texto que é assinado (uma linha, campos na ordem fixa). */
export function updateMessage(m: Pick<UpdateSig, 'version' | 'size' | 'sha256'>): Buffer {
  return Buffer.from(
    `${UPDATE_FORMAT}|${UPDATE_PRODUCT}|${m.version}|${m.size}|${m.sha256}`,
    'utf8',
  );
}

/** Compara versões "1.2.3" (negativo = a < b). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export function isVersion(v: unknown): v is string {
  return typeof v === 'string' && VERSION_RE.test(v);
}

/** Lê e confere o `.sig`. Devolve os dados só se a assinatura for verdadeira. */
export function parseAndVerifySig(raw: string, publicKeyPem = UPDATE_PUBLIC_KEY): UpdateSig {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('Carimbo ilegível.');
  }
  const parsed = updateSigSchema.safeParse(data);
  if (!parsed.success) throw new Error('Carimbo em formato errado.');
  const sig = parsed.data;
  const ok = verify(
    null,
    updateMessage(sig),
    createPublicKey(publicKeyPem),
    Buffer.from(sig.signature, 'base64'),
  );
  if (!ok) throw new Error('Carimbo falso: este instalador não é do projeto.');
  return sig;
}

/** Usado só nos testes (o carimbo de verdade é feito por build/sign-update.mjs). */
export function signForTests(bytes: Buffer, version: string, privateKeyPem: string): UpdateSig {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const meta = { version, size: bytes.length, sha256 };
  const signature = sign(null, updateMessage(meta), createPrivateKey(privateKeyPem)).toString(
    'base64',
  );
  return { format: UPDATE_FORMAT, product: UPDATE_PRODUCT, ...meta, signature };
}
