// The rules of the game as data. Every choice that is still open in the
// design lives here, so a playtest can switch it without touching the engine.

import { SUIT_NAMES } from './cards.js';

/** The four powers that 2nd place can trigger. */
export const POWERS = Object.freeze({
  TRUMPS: 'trumps', // choose the trump suit
  BANK: 'bank', // bank points
  RECALL: 'recall', // take a card from your discard pile back into your hand
  LEAD: 'lead', // lead the next trick
});

/**
 * Which power each suit triggers, indexed by suit (clubs, diamonds, hearts, spades).
 * "original" is the set Mark agreed. "swapped" is the suggested swap of the
 * clubs and spades powers, which Mark has not confirmed.
 */
export const POWER_PRESETS = Object.freeze({
  original: Object.freeze([POWERS.TRUMPS, POWERS.BANK, POWERS.RECALL, POWERS.LEAD]),
  swapped: Object.freeze([POWERS.LEAD, POWERS.BANK, POWERS.RECALL, POWERS.TRUMPS]),
  // Mark, 12-20: hearts win hearts and minds (lead next); spades dig up a bulb (replant).
  heartsLead: Object.freeze([POWERS.TRUMPS, POWERS.BANK, POWERS.LEAD, POWERS.RECALL]),
});

export const PLAYER_COUNT = 4;

/**
 * @typedef {object} Rules
 * @property {number} playerCount Always 4 for now.
 * @property {number} startingDeckSize Cards each player starts with (4..8). The lowest
 *   playerCount x startingDeckSize cards are dealt; the rest form the market.
 * @property {1 | 2} decks How many 52-card decks are used. With two, every card appears twice;
 *   when identical cards meet in a trick, the one played first beats the other.
 * @property {number} marketSize Face-up market cards (4).
 * @property {'original' | 'swapped' | 'heartsLead'} suitPowers Which power each suit gives 2nd place.
 * @property {'random' | 'none' | number} startingTrump A random suit, no trumps, or a fixed suit (0..3).
 * @property {'random' | number} firstLeader A random player, or a fixed seat.
 * @property {boolean} mustFollowSuit Players must follow the led suit when they can.
 * @property {number} followFrom When mustFollowSuit is off: once any player has at least this
 *   many points, players must follow suit for the rest of the game (0 = never).
 * @property {boolean} trumpsNeedVoid A trump beats the led suit only if its player had none of
 *   the led suit; otherwise it ranks as an ordinary off-suit card.
 * @property {number} bankPoints Points banked by the diamonds power.
 * @property {boolean} recallOptional 2nd place may decline the hearts power.
 * @property {'any' | 'lowest'} rescueChoice What a player whose last card rots may take (forced rotting only).
 * @property {'forced' | 'optional'} rotting Whether last place's card must rot.
 *   'optional': last place chooses whether their card rots, but can never rot their
 *   final card, so nobody runs out of cards and there is no fresh start.
 * @property {'lower' | 'higher'} buyTies Where players tied on points stand when buying:
 *   'lower' counts a tie as the worse place, 'higher' as the better place.
 * @property {'short' | 'medium' | 'long'} gameLength The target score, for the 'targetScore' ending.
 * @property {'targetScore' | 'deckEmpty' | 'marketEmpty'} endCondition When the game ends.
 *   'targetScore': the game ends the moment anyone reaches the target score (the rest of
 *   that day's rewards are skipped).
 *   When the market runs dry, 3rd place gets nothing.
 *   'deckEmpty': play on after the market deck runs out; once no market cards are left at all,
 *   3rd place's card rots too; the game ends after the day in which any player runs out of cards.
 *   'marketEmpty': the game ends after the day in which a bought card cannot be replaced.
 */

/** Target scores for the 'targetScore' ending. */
export const TARGET_SCORES = Object.freeze({ short: 15, medium: 25, long: 35 });

/**
 * The rules of the shared friends edition (Mark's ending of 12-19: the game
 * ends when someone runs out of cards; last place's card always rots).
 * @type {Readonly<Rules>}
 */
export const FRIENDS_RULES = Object.freeze({
  playerCount: PLAYER_COUNT,
  startingDeckSize: 6,
  decks: 1,
  marketSize: 4,
  suitPowers: 'original',
  startingTrump: 'random',
  firstLeader: 'random',
  mustFollowSuit: true,
  followFrom: 0,
  trumpsNeedVoid: false,
  bankPoints: 1,
  recallOptional: true,
  rescueChoice: 'any',
  rotting: 'forced',
  buyTies: 'lower',
  gameLength: 'medium',
  endCondition: 'deckEmpty',
});

/**
 * The rules being playtested: rotting is optional and the game ends at a target score.
 * @type {Readonly<Rules>}
 */
export const DEFAULT_RULES = Object.freeze({
  ...FRIENDS_RULES,
  rotting: 'optional',
  buyTies: 'higher',
  suitPowers: 'heartsLead',
  mustFollowSuit: false,
  followFrom: 10,
  endCondition: 'targetScore',
});

/** The score that ends the game under the 'targetScore' ending. @param {Rules} rules */
export function targetScore(rules) {
  return TARGET_SCORES[rules.gameLength];
}

/**
 * Fill in defaults and reject anything invalid.
 * @param {Partial<Rules>} [partial]
 * @returns {Rules}
 */
export function normalizeRules(partial = {}) {
  const r = { ...DEFAULT_RULES, ...partial };
  const fail = (msg) => {
    throw new Error(`Invalid rules: ${msg}`);
  };
  if (r.playerCount !== PLAYER_COUNT) fail('the game is designed for exactly 4 players');
  if (r.decks !== 1 && r.decks !== 2) fail('decks must be 1 or 2');
  if (!Number.isInteger(r.startingDeckSize) || r.startingDeckSize < 4 || r.startingDeckSize > 6 * r.decks + 2) {
    fail(`starting deck size must be a whole number from 4 to ${6 * r.decks + 2}`);
  }
  // With two decks the starting decks take whole ranks (both copies of each card).
  if (r.startingDeckSize % r.decks !== 0) fail('with two decks the starting deck size must be even');
  if (!Number.isInteger(r.marketSize) || r.marketSize < 1 || r.marketSize > 6) fail('market size must be 1 to 6');
  if (52 * r.decks - r.playerCount * r.startingDeckSize < r.marketSize + 1) fail('not enough cards left for the market');
  if (!(r.suitPowers in POWER_PRESETS)) fail(`unknown suit powers "${r.suitPowers}"`);
  const t = r.startingTrump;
  if (!(t === 'random' || t === 'none' || (Number.isInteger(t) && t >= 0 && t <= 3))) {
    fail('starting trump must be "random", "none" or a suit 0..3');
  }
  const l = r.firstLeader;
  if (!(l === 'random' || (Number.isInteger(l) && l >= 0 && l < r.playerCount))) fail('first leader must be "random" or a seat');
  if (typeof r.mustFollowSuit !== 'boolean') fail('mustFollowSuit must be true or false');
  if (!Number.isInteger(r.followFrom) || r.followFrom < 0 || r.followFrom > 60) fail('followFrom must be 0 to 60 points');
  if (typeof r.trumpsNeedVoid !== 'boolean') fail('trumpsNeedVoid must be true or false');
  if (!Number.isInteger(r.bankPoints) || r.bankPoints < 0 || r.bankPoints > 5) fail('bank points must be 0 to 5');
  if (typeof r.recallOptional !== 'boolean') fail('recallOptional must be true or false');
  if (r.rescueChoice !== 'any' && r.rescueChoice !== 'lowest') fail('rescue choice must be "any" or "lowest"');
  if (r.rotting !== 'forced' && r.rotting !== 'optional') fail('rotting must be "forced" or "optional"');
  if (r.buyTies !== 'lower' && r.buyTies !== 'higher') fail('buyTies must be "lower" or "higher"');
  if (!(r.gameLength in TARGET_SCORES)) fail('game length must be "short", "medium" or "long"');
  if (!['targetScore', 'deckEmpty', 'marketEmpty'].includes(r.endCondition)) fail('end condition must be "targetScore", "deckEmpty" or "marketEmpty"');
  // With optional rotting nobody can run out of cards, so that ending could never come.
  if (r.rotting === 'optional' && r.endCondition === 'deckEmpty') fail('the "runs out of cards" ending needs forced rotting');
  return r;
}

/** The power a card of this suit gives 2nd place. @param {Rules} rules @param {number} suit */
export function powerForSuit(rules, suit) {
  return POWER_PRESETS[rules.suitPowers][suit];
}

/** Plain-English description of a power, for logs and the rules screen. @param {string} power @param {Rules} rules */
export function powerDescription(power, rules) {
  switch (power) {
    case POWERS.TRUMPS:
      return 'choose the trump suit';
    case POWERS.BANK:
      return `bank ${rules.bankPoints} point${rules.bankPoints === 1 ? '' : 's'}`;
    case POWERS.RECALL:
      return 'take a card from your discard pile back into your hand';
    case POWERS.LEAD:
      return 'lead the next trick';
    default:
      return power;
  }
}

/** Short themed name of a power. @param {string} power */
export function powerTitle(power) {
  return (
    {
      [POWERS.TRUMPS]: 'Set the fashion',
      [POWERS.BANK]: 'Bank a guilder',
      [POWERS.RECALL]: 'Replant',
      [POWERS.LEAD]: 'Open trading',
    }[power] ?? power
  );
}

/** Ranks dealt as starting decks, as text such as "2 to 7". @param {Rules} rules */
export function startingRankText(rules) {
  const top = 1 + rules.startingDeckSize / (rules.decks ?? 1); // 4 players x n cards = the lowest n / decks ranks
  return `2 to ${top}`;
}

export { SUIT_NAMES };
