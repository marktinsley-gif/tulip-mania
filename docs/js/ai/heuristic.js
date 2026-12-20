// A rule-of-thumb computer player.
//
// For each card it could play, it estimates how likely each place in the
// trick is (by imagining the unseen cards many times), and what each place
// would be worth to it right now:
//   1st: the streak points, plus a little for keeping the streak and the lead;
//   2nd: the power of the card's suit;
//   3rd: how much the best card it may buy would improve its deck;
//   4th: how much losing this card would improve (or hurt) its deck, and the
//        rescue pick if this is its last card.
// Deck changes are worth more early, when the deck will be played through
// many more times, and nothing at the very end. That is what lets it decide
// when coming last on purpose is worth it.

import { orderKey, rankOf, suitOf } from '../engine/cards.js';
import { buyChoiceCount, deckSize, followRequired, marketDeckCount, playStrength } from '../engine/game.js';
import { nextFloat, nextInt } from '../engine/rng.js';
import { POWERS, powerForSuit, targetScore } from '../engine/rules.js';

export const DEFAULT_PARAMS = Object.freeze({
  K: 0.55, // points per unit of average deck quality per trick still to play
  qualityExp: 1.2, // high cards are worth disproportionately more
  trumpBonus: 0.5, // extra quality of a card in the trump suit
  streakFuture: 0.4, // value of holding a streak into the next trick
  leadValue: 0.2, // value of leading the next trick
  pointsPerDay: 0.75, // how fast the leader's score grows, for guessing how long a target-score game has left
  trumpPowerBase: 0.15, // value of choosing trumps, before counting the cards it helps
  recallFactor: 0.9, // value of recalling, per unit of the recalled card's quality
  samples: 32, // imagined deals per decision
  noise: 0, // random error added to each card's value (for easy players)
  blunder: 0, // chance of playing a random legal card (for easy players)
});

/** How good a card is to own, 0 (a 2) to about 1.3 (the Ace of trumps). */
export function cardQuality(card, trump, P) {
  const base = ((rankOf(card) - 2) / 12) ** P.qualityExp;
  return base + (trump !== null && suitOf(card) === trump ? P.trumpBonus : 0);
}

/**
 * A rough count of the days still to come after this one. Each day uses one
 * market card. Under the 'deckEmpty' ending, play goes on after the market is
 * gone, with two cards rotting each day, until someone runs out.
 */
export function futureTricks(state, P = DEFAULT_PARAMS) {
  if (state.rules.endCondition === 'targetScore') {
    let top = 0;
    for (const p of state.players) top = Math.max(top, p.score);
    return Math.max(0, Math.ceil((targetScore(state.rules) - top) / P.pointsPerDay) - 1);
  }
  const market = marketDeckCount(state);
  if (state.rules.endCondition !== 'deckEmpty') return market;
  let smallest = Infinity;
  for (const p of state.players) smallest = Math.min(smallest, deckSize(p));
  return market + state.market.faceUp.length + Math.max(0, 2 * smallest - 2);
}

/** Value of ending the game now, from `me`'s point of view. */
function endNowValue(state, me) {
  const mine = state.players[me].score;
  let best = -Infinity;
  state.players.forEach((p, i) => {
    if (i !== me) best = Math.max(best, p.score);
  });
  return mine > best ? 4 : mine === best ? 0 : -4;
}

function deckOf(state, me) {
  const p = state.players[me];
  return p.hand.concat(p.discard);
}

function avgQuality(cards, trump, P) {
  if (!cards.length) return 0;
  let t = 0;
  for (const c of cards) t += cardQuality(c, trump, P);
  return t / cards.length;
}

/**
 * What each place in this trick would be worth to `me` if they played `card`.
 * @returns {number[]} values for 1st, 2nd, 3rd and 4th
 */
export function placeValues(state, me, card, P = DEFAULT_PARAMS) {
  const trump = state.trump;
  const pl = state.players[me];
  const deck = deckOf(state, me); // includes `card`, which is still in hand
  const D = deck.length;
  const avg = avgQuality(deck, trump, P);
  const future = futureTricks(state, P); // days still to come after this one
  const optionalRot = state.rules.rotting === 'optional';
  const noMarket = state.market.faceUp.length === 0;
  const qc = cardQuality(card, trump, P);

  const v1 = pl.streak + 1 + (future > 0 ? P.streakFuture + P.leadValue : 0);

  let v2 = 0;
  switch (powerForSuit(state.rules, suitOf(card))) {
    case POWERS.BANK:
      v2 = state.rules.bankPoints;
      break;
    case POWERS.LEAD:
      v2 = future > 0 ? P.leadValue : 0;
      break;
    case POWERS.TRUMPS: {
      if (future > 0) {
        const best = bestTrumpFor(state, me, P);
        const now = avgQuality(deck, trump, P);
        const then = avgQuality(deck, best, P);
        v2 = P.trumpPowerBase + P.K * Math.min(future, D) * Math.max(0, then - now);
      }
      break;
    }
    case POWERS.RECALL: {
      if (future > 0) {
        let best = qc;
        for (const c of pl.discard) best = Math.max(best, cardQuality(c, trump, P));
        v2 = P.recallFactor * (best + 0.2);
      }
      break;
    }
  }

  // 3rd: buy the best card allowed (score positions as they stand now).
  const allowed = state.market.faceUp.slice(0, buyChoiceCount(state, me));
  let bestBuy = -Infinity;
  for (const c of allowed) bestBuy = Math.max(bestBuy, cardQuality(c, trump, P));
  const rotOnly = D - 1 === 0 ? endNowValue(state, me) : (P.K * future * (avg - qc)) / (D - 1);
  // When the market is gone (new ending), 3rd place's card rots too.
  const v3 = noMarket && state.rules.endCondition === 'deckEmpty' ? rotOnly : allowed.length ? (P.K * future * (bestBuy - avg)) / (D + 1) : 0;

  // 4th: this card rots (with optional rotting, only if that helps, and never the final card).
  let v4;
  if (optionalRot) {
    v4 = D - 1 === 0 ? 0 : Math.max(0, (P.K * future * (avg - qc)) / (D - 1));
  } else if (noMarket) {
    v4 = rotOnly;
  } else if (D - 1 === 0) {
    let bestAny = qc;
    const options = state.rules.rescueChoice === 'lowest' ? state.market.faceUp.slice(0, 1) : state.market.faceUp;
    for (const c of options) bestAny = Math.max(bestAny, cardQuality(c, trump, P));
    v4 = P.K * future * (bestAny - qc);
  } else {
    v4 = (P.K * future * (avg - qc)) / (D - 1);
  }
  return [v1, v2, v3, v4];
}

/** The trump suit that would most strengthen `me`'s cards, with the hand counting double. */
export function bestTrumpFor(state, me, P = DEFAULT_PARAMS) {
  const pl = state.players[me];
  let best = state.trump ?? 0;
  let bestScore = -Infinity;
  for (let s = 0; s < 4; s++) {
    let score = 0;
    for (const c of pl.hand) if (suitOf(c) === s) score += 2 * (1 + (rankOf(c) - 2) / 12);
    for (const c of pl.discard) if (suitOf(c) === s) score += 1 + (rankOf(c) - 2) / 12;
    // Cards other players are known to hold in that suit count against it.
    state.knowledge.owner.forEach((owner, c) => {
      if (owner >= 0 && owner !== me && suitOf(c) === s && !state.trash.includes(c)) score -= 0.5;
    });
    if (s === state.trump) score += 0.01; // keep the current trump on a tie
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

/**
 * Chance of each place for each candidate card, estimated over imagined deals.
 * `worlds` are complete states (determinizations) in which the cards of the
 * players still to play are known; they are assumed to play any legal card.
 * @returns {number[][]} per candidate, the probability of 1st..4th
 */
export function placeProbabilities(worlds, me, candidates, samples, rng) {
  const n = worlds[0].players.length;
  const out = candidates.map(() => [0, 0, 0, 0]);
  const base = worlds[0];
  const trick = base.trick;
  const played = trick.plays;
  const needVoid = base.rules.trumpsNeedVoid;
  // How a card would rank if played from this hand (a trump from a hand holding the led suit may count as off-suit).
  const strengthFrom = (card, hand, led) =>
    needVoid && trump !== null && suitOf(card) === trump && led !== trump && hand.some((c) => c !== card && suitOf(c) === led)
      ? orderKey(card)
      : playStrength(card, led, trump);
  const later = [];
  for (let k = 1; k <= n - 1 - trick.plays.length; k++) later.push((me + k) % n);
  const trump = base.trump;

  let total = 0;
  for (let s = 0; s < samples; s++) {
    const w = worlds[s % worlds.length];
    // One shared random draw per sample keeps the comparison between candidates fair.
    const draws = later.map(() => nextFloat(rng));
    for (let ci = 0; ci < candidates.length; ci++) {
      const card = candidates[ci];
      const led = trick.ledSuit ?? suitOf(card);
      const mine = trick.ledSuit === null ? playStrength(card, led, trump) : strengthFrom(card, w.players[me].hand, led);
      let better = 0;
      for (const p of played) if ((p.weak ? orderKey(p.card) : playStrength(p.card, led, trump)) >= mine) better++;
      for (let k = 0; k < later.length; k++) {
        const hand = w.players[later[k]].hand;
        if (!hand.length) continue;
        let follow = 0;
        if (followRequired(w)) for (const c of hand) if (suitOf(c) === led) follow++;
        const pickFrom = follow > 0 ? follow : hand.length;
        let idx = Math.floor(draws[k] * pickFrom);
        let chosen = -1;
        for (const c of hand) {
          if (follow > 0 && suitOf(c) !== led) continue;
          if (idx-- === 0) {
            chosen = c;
            break;
          }
        }
        if (chosen >= 0 && strengthFrom(chosen, hand, led) > mine) better++;
      }
      out[ci][Math.min(better, 3)]++;
    }
    total++;
  }
  for (const row of out) for (let i = 0; i < 4; i++) row[i] /= total;
  return out;
}

/** Expected value of each candidate card. */
export function scoreCandidates(state, worlds, me, candidates, P, rng) {
  const probs = placeProbabilities(worlds, me, candidates, P.samples, rng);
  return candidates.map((card, i) => {
    const v = placeValues(state, me, card, P);
    let ev = 0;
    for (let k = 0; k < 4; k++) ev += probs[i][k] * v[k];
    return { card, ev, probs: probs[i], values: v };
  });
}

/**
 * Choose an action for whoever is pending.
 * @param {any} state the bot's own view, or a complete state inside a simulation
 * @param {any[]} actions the legal actions
 * @param {any[]} worlds complete states consistent with the bot's view
 */
export function chooseHeuristic(state, actions, worlds, P, rng) {
  if (actions.length === 1) return actions[0];
  const pending = state.pending;
  const me = pending.player;
  if (P.blunder > 0 && nextFloat(rng) < P.blunder) return actions[nextInt(rng, actions.length)];
  switch (pending.type) {
    case 'play': {
      const scored = scoreCandidates(state, worlds, me, actions.map((a) => a.card), P, rng);
      let best = 0;
      let bestEv = -Infinity;
      scored.forEach((s, i) => {
        const ev = s.ev + (P.noise ? (nextFloat(rng) - 0.5) * 2 * P.noise : 0);
        if (ev > bestEv) {
          bestEv = ev;
          best = i;
        }
      });
      return actions[best];
    }
    case 'buy':
      return maxBy(actions, (a) => cardQuality(a.card, state.trump, P));
    case 'recall':
      return maxBy(actions, (a) => (a.card === null ? -1 : cardQuality(a.card, state.trump, P)));
    case 'rot': {
      // Rot the card when the deck is better off without it for the days left.
      const deck = deckOf(state, me);
      const gain = futureTricks(state, P) > 0 ? avgQuality(deck, state.trump, P) - cardQuality(pending.card, state.trump, P) : -1;
      return actions.find((a) => a.rot === gain > 0) ?? actions[0];
    }
    case 'chooseTrump': {
      const suit = bestTrumpFor(state, me, P);
      return actions.find((a) => a.suit === suit) ?? actions[0];
    }
    default:
      return actions[0];
  }
}

function maxBy(list, f) {
  let best = list[0];
  let bv = -Infinity;
  for (const x of list) {
    const v = f(x);
    if (v > bv) {
      bv = v;
      best = x;
    }
  }
  return best;
}
