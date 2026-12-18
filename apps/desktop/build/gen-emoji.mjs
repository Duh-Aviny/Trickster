/**
 * Gera src/renderer/src/components/emoji-data.json a partir do emojibase-data (MIT), com os
 * nomes em português para a busca do seletor de emojis do chat (0.5.0).
 * Uso: node build/gen-emoji.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(require.resolve('emojibase-data/pt/compact.json'), 'utf8'));
// Grupos: 0 carinhas, 1 pessoas, 3 animais, 4 comida, 5 viagens, 6 atividades, 7 objetos,
// 8 símbolos, 9 bandeiras (2 = "componentes", como tons de pele soltos, fica de fora).
const out = data
  .filter((e) => typeof e.group === 'number' && e.group !== 2)
  .sort((a, b) => a.order - b.order)
  .map((e) => [e.group, e.unicode, [e.label, ...(e.tags ?? [])].join(' ').toLowerCase()]);
const file = join(here, '../src/renderer/src/components/emoji-data.json');
writeFileSync(file, JSON.stringify(out));
console.info(`${out.length} emojis → ${file}`);
