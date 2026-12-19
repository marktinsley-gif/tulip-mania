// Cards are integers 0..51: id = suit * 13 + (rank - 2). With two decks the
// second deck's cards are 52..103 (the same layout plus 52): identical cards
// have different ids, so every card can still be tracked.
// Suits are numbered in their agreed order, lowest first:
// clubs (0) < diamonds (1) < hearts (2) < spades (3).
// Ranks run 2..14, with the Ace high (14).

export const SUITS = Object.freeze([0, 1, 2, 3]);
export const SUIT_NAMES = Object.freeze(['clubs', 'diamonds', 'hearts', 'spades']);
export const SUIT_SINGULAR = Object.freeze(['club', 'diamond', 'heart', 'spade']);
// Each symbol carries U+FE0E so that it is drawn as text, never as a colour emoji.
export const SUIT_SYMBOLS = Object.freeze(['♣\uFE0E', '♦\uFE0E', '♥\uFE0E', '♠\uFE0E']);
export const RANKS = Object.freeze([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);

const RANK_SHORT = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const RANK_LONG = { 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' };

export const DECK_SIZE = 52;
/** The most decks a game may use. */
export const MAX_DECKS = 2;

/** @param {number} card */
export const suitOf = (card) => Math.floor((card % DECK_SIZE) / 13);
/** @param {number} card */
export const rankOf = (card) => (card % 13) + 2;
/** @param {number} suit @param {number} rank */
export const cardOf = (suit, rank) => suit * 13 + (rank - 2);

/** Every card in play, as ids 0..51 (and 52..103 for a second deck). @param {number} [decks] */
export const allCards = (decks = 1) => Array.from({ length: DECK_SIZE * decks }, (_, i) => i);

/**
 * The single agreed card order: by rank, with suit breaking ties.
 * Used to sort the market and to split ties between off-suit cards.
 * @param {number} card
 */
export const orderKey = (card) => rankOf(card) * 4 + suitOf(card);

/** @param {number} a @param {number} b */
export const compareCards = (a, b) => orderKey(a) - orderKey(b);

/** @param {number[]} cards */
export const sortCards = (cards) => cards.sort(compareCards);

/** Hand display order: grouped by suit, then by rank. */
export const compareForHand = (a, b) => suitOf(a) - suitOf(b) || rankOf(a) - rankOf(b);

/** @param {number} rank */
export const rankLabel = (rank) => RANK_SHORT[rank] ?? String(rank);

/** Short label such as "Q♥" or "10♣". @param {number} card */
export const cardLabel = (card) => rankLabel(rankOf(card)) + SUIT_SYMBOLS[suitOf(card)];

/** Long name such as "Queen of hearts". @param {number} card */
export const cardName = (card) => {
  const r = rankOf(card);
  return `${RANK_LONG[r] ?? String(r)} of ${SUIT_NAMES[suitOf(card)]}`;
};

/** @param {number} suit */
export const isRedSuit = (suit) => suit === 1 || suit === 2;

/** @param {unknown} card */
export const isCard = (card) => Number.isInteger(card) && /** @type {number} */ (card) >= 0 && /** @type {number} */ (card) < DECK_SIZE * MAX_DECKS;
