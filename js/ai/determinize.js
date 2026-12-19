// Computer players must not peek at hidden cards. A bot sees only its own
// view of the game (see viewFor). To plan, it imagines complete games that
// fit everything it can see: a "determinization". Each one deals the unseen
// cards out at random, while respecting what is publicly known:
//   - a card someone played or bought, and that is not in sight now, must be
//     back in that player's hand;
//   - starting cards nobody has seen yet are in opponents' hands;
//   - market cards nobody has bought are in the market deck, in unknown order;
//   - a player who failed to follow a suit holds no unseen card of that suit
//     until their hand is refilled.

import { compareForHand, suitOf } from '../engine/cards.js';
import { cloneState, handCount } from '../engine/game.js';
import { nextInt, shuffle } from '../engine/rng.js';

/**
 * Cards whose location is hidden from `me`, split by what is known about them.
 * @param {any} view
 * @param {number} me
 */
export function hiddenCards(view, me) {
  const total = 52 * (view.rules.decks ?? 1);
  const visible = new Uint8Array(total);
  const mark = (c) => (visible[c] = 1);
  view.players.forEach((p, i) => {
    if (i === me && p.hand) p.hand.forEach(mark);
    p.discard.forEach(mark);
  });
  view.trash.forEach(mark);
  view.market.faceUp.forEach(mark);
  if (view.trick && !view.resolution && view.phase !== 'over') view.trick.plays.forEach((pl) => mark(pl.card));

  const startPool = new Uint8Array(total);
  view.startingPool.forEach((c) => (startPool[c] = 1));

  const knownInHand = view.players.map(() => []);
  const unknownStart = [];
  const marketDeck = [];
  for (let c = 0; c < total; c++) {
    if (visible[c]) continue;
    const owner = view.knowledge.owner[c];
    if (owner >= 0 && owner !== me) knownInHand[owner].push(c);
    else if (startPool[c]) unknownStart.push(c);
    else marketDeck.push(c);
  }
  return { knownInHand, unknownStart, marketDeck };
}

/**
 * One complete, plausible game consistent with `me`'s view.
 * @param {any} view
 * @param {number} me
 * @param {import('../engine/rng.js').Rng} rng
 * @param {ReturnType<typeof hiddenCards>} [hidden] Precomputed hidden cards, to save time.
 */
export function determinize(view, me, rng, hidden = hiddenCards(view, me)) {
  const s = cloneState(view);
  s.log = null;
  s.viewer = undefined;
  s.rng = { s: nextInt(rng, 4294967296) };

  const n = s.players.length;
  const slots = s.players.map((p, i) => (i === me ? 0 : handCount(p) - hidden.knownInHand[i].length));
  const hands = s.players.map((p, i) => (i === me ? p.hand.slice() : hidden.knownInHand[i].slice()));

  const deal = assignWithVoids(hidden.unknownStart, slots, s.knowledge.voids, rng) ?? assignIgnoringVoids(hidden.unknownStart, slots, rng);
  for (let i = 0; i < n; i++) {
    if (i === me) continue;
    hands[i].push(...deal[i]);
    s.players[i].hand = hands[i].sort(compareForHand);
    s.players[i].handCount = hands[i].length;
  }
  s.market.deck = shuffle(hidden.marketDeck.slice(), rng);
  s.market.deckCount = s.market.deck.length;
  return s;
}

function assignIgnoringVoids(cards, slots, rng) {
  const pool = shuffle(cards.slice(), rng);
  return slots.map((k) => pool.splice(0, Math.max(0, k)));
}

/** Random deal that respects known voids; null if none was found quickly. */
function assignWithVoids(cards, slots, voids, rng) {
  if (!voids.some((v) => v.some(Boolean))) return null;
  for (let attempt = 0; attempt < 24; attempt++) {
    const pool = shuffle(cards.slice(), rng);
    // Place the most constrained cards first: those that fewer players can hold.
    const holders = (c) => slots.reduce((k, free, i) => k + (free > 0 && !voids[i][suitOf(c)] ? 1 : 0), 0);
    pool.sort((a, b) => holders(a) - holders(b));
    const free = slots.slice();
    const out = slots.map(() => []);
    let ok = true;
    for (const c of pool) {
      let total = 0;
      for (let i = 0; i < free.length; i++) if (free[i] > 0 && !voids[i][suitOf(c)]) total += free[i];
      if (total === 0) {
        ok = false;
        break;
      }
      let r = nextInt(rng, total);
      for (let i = 0; i < free.length; i++) {
        if (free[i] > 0 && !voids[i][suitOf(c)]) {
          if (r < free[i]) {
            out[i].push(c);
            free[i]--;
            break;
          }
          r -= free[i];
        }
      }
    }
    if (ok) return out;
  }
  return null;
}
