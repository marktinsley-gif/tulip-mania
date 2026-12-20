// The rules engine. It knows nothing about screens or computer players.
//
// A game is one plain JSON object (the state). Players change it only by
// actions: { type, player, ... }. At any moment the state's `pending` field
// says whose decision is awaited and what kind it is. This shape lets the
// same engine run in a browser, in tests, in simulations and, later, on a
// server for online play, where `viewFor` gives each player only what they
// may see.

import { allCards, cardLabel, compareCards, compareForHand, isCard, orderKey, rankOf, suitOf, sortCards } from './cards.js';
import { createRng, nextInt, shuffle } from './rng.js';
import { POWERS, normalizeRules, powerForSuit, targetScore } from './rules.js';

export const STATE_VERSION = 1;

/**
 * @typedef {import('./rules.js').Rules} Rules
 * @typedef {{ player: number, card: number }} Play
 * @typedef {{ type: 'play', player: number }
 *   | { type: 'chooseTrump', player: number }
 *   | { type: 'recall', player: number, optional: boolean }
 *   | { type: 'buy', player: number, reason: 'third' | 'rescue', choices: number[] }
 *   | { type: 'rot', player: number, card: number }} Pending
 * @typedef {{ type: 'play', player: number, card: number }
 *   | { type: 'chooseTrump', player: number, suit: number }
 *   | { type: 'recall', player: number, card: number | null }
 *   | { type: 'buy', player: number, card: number }
 *   | { type: 'rot', player: number, rot: boolean }} Action
 */

export class IllegalActionError extends Error {}

/**
 * Start a new game.
 * @param {{ players: { name: string, kind?: string, level?: string }[], rules?: Partial<Rules>, seed: number | string }} options
 */
export function createGame({ players, rules: partialRules, seed }) {
  const rules = normalizeRules(partialRules);
  if (!Array.isArray(players) || players.length !== rules.playerCount) {
    throw new Error(`A game needs exactly ${rules.playerCount} players`);
  }
  const rng = createRng(seed);
  const ordered = sortCards(allCards(rules.decks));
  const startCount = rules.playerCount * rules.startingDeckSize;
  const low = shuffle(ordered.slice(0, startCount), rng);
  const high = shuffle(ordered.slice(startCount), rng);

  const n = rules.startingDeckSize;
  const state = {
    version: STATE_VERSION,
    rules,
    seed,
    rng,
    players: players.map((p, i) => ({
      name: String(p.name ?? `Player ${i + 1}`),
      kind: p.kind ?? 'human',
      level: p.level ?? null,
      hand: low.slice(i * n, (i + 1) * n).sort(compareForHand),
      handCount: n,
      discard: [],
      score: 0,
      streak: 0,
      bestStreak: 0,
      stats: { first: 0, second: 0, third: 0, fourth: 0, bought: 0, rotted: 0, rescues: 0, reshuffles: 0 },
    })),
    market: {
      faceUp: sortCards(high.slice(0, rules.marketSize)),
      deck: high.slice(rules.marketSize),
      deckCount: high.length - rules.marketSize,
    },
    // Which cards a game piece could belong to: the starting pool (dealt) or the market pool.
    startingPool: ordered.slice(0, startCount),
    trash: [],
    trump: /** @type {number | null} */ (null),
    trickNumber: 0,
    trick: /** @type {{ number: number, leader: number, ledSuit: number | null, plays: Play[] }} */ (null),
    lastTrick: null,
    resolution: null,
    pending: /** @type {Pending | null} */ (null),
    phase: 'playing',
    // Under the 'marketEmpty' ending: set when a bought card could not be replaced, ending the game after this day.
    marketExhausted: false,
    // Set once the market deck has run out (so it is announced only once).
    marketDeckEmpty: false,
    // Set once following suit has become required under the 'followFrom' rule (announced once).
    followStarted: false,
    // Public knowledge that every player could work out by watching:
    // the owner of each card once it has been seen (-1 = not yet seen), and
    // each player's known void suits since their hand was last refilled.
    knowledge: {
      owner: new Array(52 * rules.decks).fill(-1),
      voids: players.map(() => [false, false, false, false]),
    },
    result: null,
    log: [],
    actionCount: 0,
  };

  if (rules.startingTrump === 'random') state.trump = nextInt(rng, 4);
  else if (rules.startingTrump === 'none') state.trump = null;
  else state.trump = rules.startingTrump;

  const leader = rules.firstLeader === 'random' ? nextInt(rng, rules.playerCount) : rules.firstLeader;
  log(state, { type: 'gameStart', trump: state.trump, leader, marketDeck: state.market.deck.length });
  startTrick(state, leader);
  return state;
}

// ---------------------------------------------------------------------------
// Reading the state

/** Number of cards in a player's hand, whether or not the hand is visible. */
export function handCount(player) {
  return player.hand ? player.hand.length : player.handCount;
}

/** Every card a player owns right now, apart from one on the table. */
export function deckSize(player) {
  return handCount(player) + player.discard.length;
}

/** Cards that are still waiting in the market deck. */
export function marketDeckCount(state) {
  return state.market.deck ? state.market.deck.length : state.market.deckCount;
}

/** True when players must follow the led suit if they can, now. */
export function followRequired(state) {
  const r = state.rules;
  if (r.mustFollowSuit) return true;
  const from = r.followFrom ?? 0;
  return from > 0 && state.players.some((p) => p.score >= from);
}

/** Cards this player may legally play now (assumes it is their turn to play). */
export function legalPlays(state, player) {
  const hand = state.players[player].hand;
  if (!hand) return [];
  const led = state.trick?.ledSuit;
  if (led === null || led === undefined || !followRequired(state)) return [...hand];
  const follow = hand.filter((c) => suitOf(c) === led);
  return follow.length ? follow : [...hand];
}

/** All legal actions for the player whose decision is pending. */
export function legalActions(state) {
  const p = state.pending;
  if (!p) return [];
  switch (p.type) {
    case 'play':
      return legalPlays(state, p.player).map((card) => ({ type: 'play', player: p.player, card }));
    case 'chooseTrump':
      return [0, 1, 2, 3].map((suit) => ({ type: 'chooseTrump', player: p.player, suit }));
    case 'recall': {
      const acts = state.players[p.player].discard.map((card) => ({ type: 'recall', player: p.player, card }));
      if (p.optional) acts.push({ type: 'recall', player: p.player, card: null });
      return acts;
    }
    case 'buy':
      return p.choices.map((card) => ({ type: 'buy', player: p.player, card }));
    case 'rot':
      return [
        { type: 'rot', player: p.player, rot: true },
        { type: 'rot', player: p.player, rot: false },
      ];
    default:
      return [];
  }
}

/**
 * How a card ranks within a trick: trumps beat the led suit, the led suit
 * beats any other suit, the higher rank beats the lower, and between two
 * off-suit cards of the same rank the suit order decides.
 */
export function playStrength(card, ledSuit, trump) {
  const s = suitOf(card);
  if (trump !== null && s === trump) return 2000 + rankOf(card);
  if (s === ledSuit) return 1000 + rankOf(card);
  return orderKey(card);
}

/** The plays of a finished trick, best first. @param {Play[]} plays */
export function rankPlays(plays, ledSuit, trump) {
  const strength = (p) => (p.weak ? orderKey(p.card) : playStrength(p.card, ledSuit, trump));
  return [...plays].sort((a, b) => strength(b) - strength(a));
}

/**
 * A player's position in the overall scores. With buyTies 'lower' (the default)
 * ties count as the worse position: 1 + the number of other players with at least
 * as many points. With 'higher' they count as the better one: 1 + the number of
 * players with more points.
 */
export function scorePosition(state, player) {
  const mine = state.players[player].score;
  const higher = state.rules.buyTies === 'higher';
  let pos = higher ? 1 : 0;
  for (const q of state.players) if (higher ? q.score > mine : q.score >= mine) pos++;
  return pos;
}

/** How many of the lowest market cards a player may choose from when they come 3rd. */
export function buyChoiceCount(state, player) {
  const k = state.rules.marketSize + 1 - scorePosition(state, player);
  return Math.max(1, Math.min(k, state.market.faceUp.length));
}

/** True when 3rd place can no longer buy, so their card rots instead. */
export function thirdRots(state) {
  return state.rules.endCondition === 'deckEmpty' && state.market.faceUp.length === 0;
}

// ---------------------------------------------------------------------------
// Changing the state

/** Apply an action and return the new state. The old state is not changed. */
export function applyAction(state, action) {
  const next = cloneState(state);
  applyActionInPlace(next, action);
  return next;
}

/** Apply an action by changing the state itself (fast path for simulations). */
export function applyActionInPlace(state, action) {
  validateAction(state, action);
  state.actionCount++;
  const pending = state.pending;
  state.pending = null;
  switch (action.type) {
    case 'play':
      doPlay(state, action.player, action.card);
      return state;
    case 'chooseTrump': {
      const from = state.trump;
      state.trump = action.suit;
      log(state, { type: 'trumpChange', player: action.player, from, to: action.suit });
      runResolution(state);
      return state;
    }
    case 'recall': {
      const pl = state.players[action.player];
      if (action.card !== null) {
        removeCard(pl.discard, action.card);
        pl.hand.push(action.card);
        pl.hand.sort(compareForHand);
        pl.handCount = pl.hand.length;
      }
      log(state, { type: 'recall', player: action.player, card: action.card });
      runResolution(state);
      return state;
    }
    case 'buy':
      doBuy(state, action.player, action.card, /** @type {any} */ (pending).reason);
      runResolution(state);
      return state;
    case 'rot':
      decideRot(state, action.player, /** @type {any} */ (pending).card, action.rot);
      runResolution(state);
      return state;
    default:
      throw new IllegalActionError(`Unknown action type "${/** @type {any} */ (action).type}"`);
  }
}

function validateAction(state, action) {
  if (state.phase === 'over') throw new IllegalActionError('The game is over');
  const p = state.pending;
  if (!p) throw new IllegalActionError('No decision is waiting');
  if (!action || typeof action !== 'object') throw new IllegalActionError('An action must be an object');
  if (action.type !== p.type) throw new IllegalActionError(`Expected a "${p.type}" action, not "${action.type}"`);
  if (action.player !== p.player) throw new IllegalActionError(`It is ${state.players[p.player].name}'s decision, not seat ${action.player}'s`);
  switch (action.type) {
    case 'play':
      if (!isCard(action.card)) throw new IllegalActionError('That is not a card');
      if (!state.players[action.player].hand.includes(action.card)) throw new IllegalActionError(`${cardLabel(action.card)} is not in your hand`);
      if (!legalPlays(state, action.player).includes(action.card)) {
        throw new IllegalActionError(`You must follow suit: ${cardLabel(action.card)} cannot be played`);
      }
      return;
    case 'chooseTrump':
      if (![0, 1, 2, 3].includes(action.suit)) throw new IllegalActionError('That is not a suit');
      return;
    case 'recall':
      if (action.card === null) {
        if (!(/** @type {any} */ (p).optional)) throw new IllegalActionError('You must choose a card to recall');
        return;
      }
      if (!state.players[action.player].discard.includes(action.card)) throw new IllegalActionError('That card is not in your discard pile');
      return;
    case 'buy':
      if (!(/** @type {any} */ (p).choices.includes(action.card))) throw new IllegalActionError('You may not take that card');
      return;
    case 'rot':
      if (typeof action.rot !== 'boolean') throw new IllegalActionError('Say whether the card rots');
      return;
    default:
      throw new IllegalActionError(`Unknown action type "${action.type}"`);
  }
}

function startTrick(state, leader) {
  if (!state.rules.mustFollowSuit && (state.rules.followFrom ?? 0) > 0 && !state.followStarted && followRequired(state)) {
    state.followStarted = true;
    log(state, { type: 'followStart', points: state.rules.followFrom });
  }
  state.trickNumber++;
  state.trick = { number: state.trickNumber, leader, ledSuit: null, plays: [] };
  if (handCount(state.players[leader]) === 0) throw new Error('Engine error: the leader has no cards');
  log(state, { type: 'trickStart', trick: state.trickNumber, leader, trump: state.trump });
  state.pending = { type: 'play', player: leader };
}

function doPlay(state, player, card) {
  const trick = state.trick;
  const pl = state.players[player];
  // A trump played while holding the led suit counts as an ordinary card under trumpsNeedVoid.
  const weak =
    state.rules.trumpsNeedVoid &&
    trick.ledSuit !== null &&
    state.trump !== null &&
    suitOf(card) === state.trump &&
    trick.ledSuit !== state.trump &&
    pl.hand.some((c) => suitOf(c) === trick.ledSuit);
  removeCard(pl.hand, card);
  pl.handCount = pl.hand.length;
  if (trick.ledSuit === null) trick.ledSuit = suitOf(card);
  else if (followRequired(state) && suitOf(card) !== trick.ledSuit) {
    state.knowledge.voids[player][trick.ledSuit] = true;
  }
  state.knowledge.owner[card] = player;
  trick.plays.push(weak ? { player, card, weak: true } : { player, card });
  log(state, { type: 'play', trick: trick.number, player, card });

  const n = state.players.length;
  if (trick.plays.length < n) {
    state.pending = { type: 'play', player: (player + 1) % n };
    return;
  }
  resolveTrick(state);
}

function resolveTrick(state) {
  const trick = state.trick;
  const ordered = rankPlays(trick.plays, trick.ledSuit, state.trump);
  const placements = ordered.map((x) => x.player);
  const cards = ordered.map((x) => x.card);
  const last = placements.length - 1;

  // Everyone keeps the card they played, except last place, whose card rots
  // (or, with optional rotting, may rot: it waits in their discard pile meanwhile).
  const lastKeeps = state.rules.rotting === 'optional';
  for (let i = 0; i < placements.length; i++) {
    if (i < last || lastKeeps) state.players[placements[i]].discard.push(cards[i]);
  }
  if (!lastKeeps) state.trash.push(cards[last]);

  const keys = ['first', 'second', 'third', 'fourth'];
  placements.forEach((p, i) => state.players[p].stats[keys[i]]++);

  state.lastTrick = { number: trick.number, leader: trick.leader, ledSuit: trick.ledSuit, trump: state.trump, plays: trick.plays, placements, cards };
  log(state, { type: 'trickEnd', trick: trick.number, placements, cards, ledSuit: trick.ledSuit, trump: state.trump });
  state.resolution = { placements, cards, step: 'win', nextLeader: placements[0] };
  runResolution(state);
}

/** Work through the rewards for each place, pausing whenever a player must decide. */
function runResolution(state) {
  const r = state.resolution;
  for (;;) {
    switch (r.step) {
      case 'win': {
        const winner = r.placements[0];
        state.players.forEach((pl, i) => {
          if (i !== winner) pl.streak = 0;
        });
        const w = state.players[winner];
        w.streak++;
        w.bestStreak = Math.max(w.bestStreak, w.streak);
        w.score += w.streak;
        log(state, { type: 'score', player: winner, points: w.streak, streak: w.streak, total: w.score });
        r.step = 'power';
        // The game ends the moment someone reaches the target: no more rewards or choices that day.
        if (endIfTargetReached(state)) return;
        break;
      }
      case 'power': {
        r.step = 'buy';
        const p = r.placements[1];
        const card = r.cards[1];
        const power = powerForSuit(state.rules, suitOf(card));
        log(state, { type: 'power', player: p, power, card });
        if (power === POWERS.BANK) {
          state.players[p].score += state.rules.bankPoints;
          log(state, { type: 'bank', player: p, points: state.rules.bankPoints, total: state.players[p].score });
          if (endIfTargetReached(state)) return;
        } else if (power === POWERS.LEAD) {
          r.nextLeader = p;
          log(state, { type: 'lead', player: p });
        } else if (power === POWERS.TRUMPS) {
          state.pending = { type: 'chooseTrump', player: p };
          return;
        } else if (power === POWERS.RECALL) {
          if (state.players[p].discard.length > 0) {
            state.pending = { type: 'recall', player: p, optional: state.rules.recallOptional };
            return;
          }
        }
        break;
      }
      case 'buy': {
        r.step = 'rot';
        const p = r.placements[2];
        if (thirdRots(state)) {
          // Nothing left to buy: 3rd place's card rots as well.
          const card = r.cards[2];
          const pl = state.players[p];
          removeCard(pl.discard, card);
          state.trash.push(card);
          pl.stats.rotted++;
          r.thirdRotted = true;
          if (state.lastTrick) state.lastTrick.thirdRotted = true;
          log(state, { type: 'rot', player: p, card, place: 3, emptied: deckSize(pl) === 0 });
          break;
        }
        const count = buyChoiceCount(state, p);
        const choices = state.market.faceUp.slice(0, count);
        if (choices.length > 0) {
          state.pending = { type: 'buy', player: p, reason: 'third', choices };
          return;
        }
        log(state, { type: 'noBuy', player: p });
        if (state.lastTrick) state.lastTrick.thirdNothing = true;
        break;
      }
      case 'rot': {
        r.step = 'refill';
        const p = r.placements[r.placements.length - 1];
        const pl = state.players[p];
        if (state.rules.rotting === 'optional') {
          const card = r.cards[r.cards.length - 1];
          if (deckSize(pl) <= 1) {
            // Your final card can never rot.
            log(state, { type: 'keep', player: p, card, forced: true });
            if (state.lastTrick) state.lastTrick.fourthKept = true;
            break;
          }
          state.pending = { type: 'rot', player: p, card };
          return;
        }
        const emptied = deckSize(pl) === 0;
        pl.stats.rotted++;
        log(state, { type: 'rot', player: p, card: r.cards[r.cards.length - 1], place: 4, emptied });
        if (emptied && state.market.faceUp.length > 0) {
          const choices = state.rules.rescueChoice === 'lowest' ? state.market.faceUp.slice(0, 1) : [...state.market.faceUp];
          state.pending = { type: 'buy', player: p, reason: 'rescue', choices };
          return;
        }
        break;
      }
      case 'refill': {
        r.step = 'end';
        state.players.forEach((pl, i) => {
          if (pl.hand.length === 0 && pl.discard.length > 0) {
            pl.hand = pl.discard.sort(compareForHand);
            pl.discard = [];
            pl.handCount = pl.hand.length;
            pl.stats.reshuffles++;
            state.knowledge.voids[i] = [false, false, false, false];
            log(state, { type: 'reshuffle', player: i, count: pl.hand.length });
          }
        });
        break;
      }
      case 'end': {
        const nextLeader = r.nextLeader;
        state.resolution = null;
        const someoneEmpty = state.players.some((pl) => deckSize(pl) === 0);
        const reached = state.rules.endCondition === 'targetScore' && state.players.some((pl) => pl.score >= targetScore(state.rules));
        if (state.marketExhausted || someoneEmpty || reached) {
          finishGame(state, reached ? 'target' : someoneEmpty ? 'deckEmpty' : 'marketEmpty');
          return;
        }
        startTrick(state, nextLeader);
        return;
      }
      default:
        throw new Error(`Engine error: unknown resolution step ${r.step}`);
    }
  }
}

/** Under the target-score ending, end the game at once when anyone has reached the target. */
function endIfTargetReached(state) {
  if (state.rules.endCondition !== 'targetScore') return false;
  if (!state.players.some((pl) => pl.score >= targetScore(state.rules))) return false;
  state.resolution = null;
  finishGame(state, 'target');
  return true;
}

/** Last place's choice, under optional rotting. */
function decideRot(state, player, card, rot) {
  const pl = state.players[player];
  if (rot) {
    removeCard(pl.discard, card);
    state.trash.push(card);
    pl.stats.rotted++;
    log(state, { type: 'rot', player, card, place: 4, emptied: false, chosen: true });
  } else {
    if (state.lastTrick) state.lastTrick.fourthKept = true;
    log(state, { type: 'keep', player, card, forced: false });
  }
}

function doBuy(state, player, card, reason) {
  const pl = state.players[player];
  const position = scorePosition(state, player);
  removeCard(state.market.faceUp, card);
  pl.discard.push(card);
  pl.stats.bought++;
  if (reason === 'rescue') pl.stats.rescues++;
  state.knowledge.owner[card] = player;
  let refill = null;
  if (state.market.deck.length > 0) {
    refill = state.market.deck.pop();
    state.market.faceUp.push(refill);
    state.market.faceUp.sort(compareCards);
  } else if (state.rules.endCondition === 'marketEmpty') {
    if (!state.marketExhausted) {
      state.marketExhausted = true;
      log(state, { type: 'marketEmpty' });
    }
  }
  state.market.deckCount = state.market.deck.length;
  log(state, { type: 'buy', player, card, reason, position, refill });
  if (state.rules.endCondition !== 'marketEmpty') {
    if (state.market.deck.length === 0 && !state.marketDeckEmpty) {
      state.marketDeckEmpty = true;
      log(state, { type: 'marketDeckEmpty', faceUp: state.market.faceUp.length });
    }
    if (state.market.faceUp.length === 0) log(state, { type: 'marketGone' });
  }
}

function finishGame(state, reason) {
  state.phase = 'over';
  state.pending = null;
  const scores = state.players.map((p) => p.score);
  const best = Math.max(...scores);
  const winners = scores.map((s, i) => (s === best ? i : -1)).filter((i) => i >= 0);
  const ranking = scores.map((s, i) => i).sort((a, b) => scores[b] - scores[a] || a - b);
  const emptied = state.players.map((p, i) => (deckSize(p) === 0 ? i : -1)).filter((i) => i >= 0);
  state.result = { scores, winners, ranking, tricks: state.trickNumber, reason, emptied };
  log(state, { type: 'gameOver', scores, winners, reason, emptied });
}

// ---------------------------------------------------------------------------
// Helpers

function removeCard(list, card) {
  const i = list.indexOf(card);
  if (i < 0) throw new Error(`Engine error: card ${cardLabel(card)} not found`);
  list.splice(i, 1);
}

function log(state, event) {
  if (state.log) state.log.push(event);
}

/** A deep copy of a state, much faster than a JSON round trip. */
export function cloneState(s) {
  return {
    ...s,
    rules: s.rules,
    rng: s.rng ? { s: s.rng.s } : null,
    players: s.players.map((p) => ({
      ...p,
      hand: p.hand ? p.hand.slice() : null,
      discard: p.discard.slice(),
      stats: { ...p.stats },
    })),
    market: { faceUp: s.market.faceUp.slice(), deck: s.market.deck ? s.market.deck.slice() : null, deckCount: s.market.deckCount },
    trash: s.trash.slice(),
    trick: s.trick ? { ...s.trick, plays: s.trick.plays.slice() } : null,
    resolution: s.resolution ? { ...s.resolution } : null,
    lastTrick: s.lastTrick ? { ...s.lastTrick } : null,
    pending: s.pending ? { ...s.pending, ...('choices' in s.pending ? { choices: s.pending.choices.slice() } : {}) } : null,
    knowledge: { owner: s.knowledge.owner.slice(), voids: s.knowledge.voids.map((v) => v.slice()) },
    log: s.log ? s.log.slice() : null,
  };
}

/**
 * What one player may see: their own hand, but only the size of everyone
 * else's hand, and only the size of the market deck. Pass null for a
 * spectator who sees no hand.
 * @param {any} state
 * @param {number | null} viewer
 */
export function viewFor(state, viewer) {
  const v = cloneState(state);
  v.rng = null;
  v.seed = null; // the seed would reveal every deal
  v.viewer = viewer;
  v.market.deck = null;
  v.market.deckCount = state.market.deck ? state.market.deck.length : state.market.deckCount;
  v.players.forEach((p, i) => {
    p.handCount = handCount(state.players[i]);
    if (i !== viewer) p.hand = null;
  });
  return v;
}

/**
 * Check that every card is in exactly one place. Used by tests and as a
 * guard when loading a saved game.
 */
export function checkInvariants(state) {
  const seen = new Map();
  const put = (card, where) => {
    if (!isCard(card)) throw new Error(`Invariant: ${where} holds a non-card ${card}`);
    if (seen.has(card)) throw new Error(`Invariant: ${cardLabel(card)} is in both ${seen.get(card)} and ${where}`);
    seen.set(card, where);
  };
  state.players.forEach((p, i) => {
    p.hand.forEach((c) => put(c, `hand ${i}`));
    p.discard.forEach((c) => put(c, `discard ${i}`));
    if (p.handCount !== p.hand.length) throw new Error(`Invariant: hand count of ${i} is stale`);
  });
  state.market.faceUp.forEach((c) => put(c, 'market'));
  state.market.deck.forEach((c) => put(c, 'market deck'));
  state.trash.forEach((c) => put(c, 'trash'));
  if (state.trick && !state.resolution && state.phase !== 'over') state.trick.plays.forEach((pl) => put(pl.card, 'trick'));
  const total = 52 * state.rules.decks;
  if (seen.size !== total) throw new Error(`Invariant: ${seen.size} cards accounted for, expected ${total}`);
  for (let i = 1; i < state.market.faceUp.length; i++) {
    if (compareCards(state.market.faceUp[i - 1], state.market.faceUp[i]) > 0) throw new Error('Invariant: market is not sorted');
  }
  return true;
}
