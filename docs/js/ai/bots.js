// The computer players offered in the game, by difficulty.
// Every bot decides from its own view of the game only (see viewFor).

import { legalActions } from '../engine/game.js';
import { createRng, nextInt } from '../engine/rng.js';
import { determinize, hiddenCards } from './determinize.js';
import { chooseHeuristic, DEFAULT_PARAMS } from './heuristic.js';
import { chooseMonteCarlo } from './montecarlo.js';

export const BOT_LEVELS = Object.freeze({
  easy: {
    label: 'Easy',
    blurb: 'Plays by rule of thumb and makes the odd mistake.',
    params: { ...DEFAULT_PARAMS, samples: 16, noise: 0.6, blunder: 0.12 },
  },
  normal: {
    label: 'Normal',
    blurb: 'Weighs the odds of each place in the trick, and what each place is worth.',
    params: { ...DEFAULT_PARAMS, samples: 48 },
  },
  hard: {
    label: 'Hard',
    blurb: 'Plays out hundreds of imagined games before each decision.',
    params: { ...DEFAULT_PARAMS },
  },
});

export const BOT_NAMES = Object.freeze(['Pieter', 'Griet', 'Hendrick', 'Maria', 'Jacob', 'Saskia', 'Willem', 'Aeltje', 'Cornelis', 'Judith', 'Frans', 'Geertruyt']);

/** Pick distinct bot names for a new game. */
export function pickBotNames(count, rng) {
  const pool = BOT_NAMES.slice();
  const out = [];
  for (let i = 0; i < count; i++) out.push(pool.splice(nextInt(rng, pool.length), 1)[0]);
  return out;
}

/**
 * Decide what a computer player does.
 * @param {any} view the player's own view (viewFor(state, seat))
 * @param {'easy' | 'normal' | 'hard'} level
 * @param {{ rng?: import('../engine/rng.js').Rng, timeMs?: number, worlds?: number, signal?: AbortSignal }} [options]
 *   `worlds` fixes how many imagined deals the hard bot uses, which makes it repeatable.
 */
export async function chooseBotAction(view, level, options = {}) {
  const rng = options.rng ?? createRng(Date.now() >>> 0);
  const actions = legalActions(view);
  if (actions.length === 0) throw new Error('This bot has no decision to make');
  if (actions.length === 1) return actions[0];
  const me = view.pending.player;
  const spec = BOT_LEVELS[level] ?? BOT_LEVELS.normal;

  if (level === 'hard') {
    const fixed = options.worlds ? { minWorlds: options.worlds, maxWorlds: options.worlds, timeMs: 0 } : {};
    const { action } = await chooseMonteCarlo(view, { rng, timeMs: options.timeMs, signal: options.signal, ...fixed });
    return action;
  }
  const hidden = hiddenCards(view, me);
  const worlds = [];
  const count = view.pending.type === 'play' ? Math.min(16, spec.params.samples) : 1;
  for (let i = 0; i < count; i++) worlds.push(determinize(view, me, rng, hidden));
  return chooseHeuristic(view, actions, worlds, spec.params, rng);
}
