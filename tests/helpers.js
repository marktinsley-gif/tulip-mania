import { cardOf, compareCards, compareForHand } from '../js/engine/cards.js';
import { createGame } from '../js/engine/game.js';
import { FRIENDS_RULES } from '../js/engine/rules.js';

const SUIT = { C: 0, D: 1, H: 2, S: 3 };
const RANK = { J: 11, Q: 12, K: 13, A: 14 };

/** Parse "QH", "10C", "AS" into a card id. */
export function c(text) {
  const suit = SUIT[text.at(-1)];
  const r = text.slice(0, -1);
  const rank = RANK[r] ?? Number(r);
  if (suit === undefined || !(rank >= 2 && rank <= 14)) throw new Error(`Bad card ${text}`);
  return cardOf(suit, rank);
}

/** Parse "QH 10C AS". */
export const cs = (text) => (text.trim() ? text.trim().split(/\s+/).map(c) : []);

export const fourPlayers = () => ['Ann', 'Ben', 'Cas', 'Dee'].map((name) => ({ name }));

/**
 * Build a game in an exact position. Cards not placed anywhere go to the trash,
 * so that every card is still accounted for.
 */
export function scenario({ hands, discards = ['', '', '', ''], market = '', deck = '', trump = 3, leader = 0, scores = [0, 0, 0, 0], streaks = [0, 0, 0, 0], rules = {} }) {
  const s = createGame({ players: fourPlayers(), seed: 1, rules: { ...FRIENDS_RULES, ...rules, startingTrump: 0, firstLeader: 0 } });
  const used = new Set();
  const take = (text) => {
    const list = cs(text);
    for (const x of list) {
      if (used.has(x)) throw new Error(`Card used twice in scenario: ${x}`);
      used.add(x);
    }
    return list;
  };
  s.players.forEach((p, i) => {
    p.hand = take(hands[i]).sort(compareForHand);
    p.handCount = p.hand.length;
    p.discard = take(discards[i]);
    p.score = scores[i];
    p.streak = streaks[i];
  });
  s.market.faceUp = take(market).sort(compareCards);
  s.market.deck = take(deck);
  s.market.deckCount = s.market.deck.length;
  s.trash = [];
  for (let x = 0; x < 52; x++) if (!used.has(x)) s.trash.push(x);
  s.trump = trump;
  s.trickNumber = 1;
  s.trick = { number: 1, leader, ledSuit: null, plays: [] };
  s.pending = { type: 'play', player: leader };
  s.log = [];
  return s;
}

/** Play one card for each seat in turn, starting with whoever is pending. */
export function playTrick(apply, state, cardsBySeat) {
  let s = state;
  for (let i = 0; i < 4; i++) {
    const p = s.pending.player;
    s = apply(s, { type: 'play', player: p, card: c(cardsBySeat[p]) });
  }
  return s;
}
