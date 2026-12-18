import { z } from 'zod';

/**
 * Cartas dos participantes (tema Joker): o dono é sempre o Ás; quem entra depois recebe
 * Rei, Dama, Valete e 10, na ordem de chegada. Os naipes são sorteados (sem repetir na sala
 * enquanto houver naipe livre).
 */
export const CARD_RANKS = ['A', 'K', 'Q', 'J', '10'] as const;
export const CARD_SUITS = ['s', 'h', 'd', 'c'] as const; // espadas, copas, ouros, paus

export const cardSchema = z.strictObject({
  rank: z.enum(CARD_RANKS),
  suit: z.enum(CARD_SUITS),
});
export type Card = z.infer<typeof cardSchema>;
export type CardRank = Card['rank'];
export type CardSuit = Card['suit'];

/** Próxima carta livre para quem chega. `random` permite testes previsíveis. */
export function nextCard(taken: readonly Card[], random: () => number = Math.random): Card | null {
  const rank = CARD_RANKS.find((r) => !taken.some((c) => c.rank === r));
  if (!rank) return null;
  const used = new Set(taken.map((c) => c.suit));
  const free = CARD_SUITS.filter((s) => !used.has(s));
  const pool = free.length > 0 ? free : CARD_SUITS;
  const suit = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ?? 's';
  return { rank, suit };
}
