// A stronger computer player that thinks ahead by playing the game out.
//
// For each option it has, it imagines many complete deals that fit what it
// can see, then plays every one of them through to the end of the game, with
// all four players using the rule-of-thumb player. The option that ends with
// the best average result (its score lead, plus a bonus for winning) is
// chosen. Every option is tried on the same imagined deals, so the
// comparison is fair. It never sees hidden cards: it only imagines them.

import { applyActionInPlace, cloneState, legalActions } from '../engine/game.js';
import { createRng, nextInt } from '../engine/rng.js';
import { determinize, hiddenCards } from './determinize.js';
import { chooseHeuristic, DEFAULT_PARAMS } from './heuristic.js';

export const MC_DEFAULTS = Object.freeze({
  timeMs: 900, // thinking time per decision
  minWorlds: 24, // always at least this many imagined deals...
  maxWorlds: 400, // ...and never more than this
  winBonus: 3, // a win is worth this many points of lead
  rolloutParams: { ...DEFAULT_PARAMS, samples: 6 },
});

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Play a complete state to the end with the rule-of-thumb player for everyone. */
export function rollout(state, rng, P) {
  let guard = 0;
  while (state.phase !== 'over') {
    const acts = legalActions(state);
    const a = acts.length === 1 ? acts[0] : chooseHeuristic(state, acts, [state], P, rng);
    applyActionInPlace(state, a);
    if (++guard > 10000) throw new Error('Rollout did not finish');
  }
  return state;
}

/** How good a finished game is for `me`. */
export function utility(finished, me, winBonus) {
  const scores = finished.players.map((p) => p.score);
  let bestOther = -Infinity;
  scores.forEach((s, i) => {
    if (i !== me) bestOther = Math.max(bestOther, s);
  });
  const margin = scores[me] - bestOther;
  const win = margin > 0 ? 1 : margin === 0 ? 0.5 : 0;
  return margin + winBonus * win;
}

/**
 * Choose the action with the best average outcome over imagined deals.
 * @param {any} view the bot's view of the game
 * @param {{ rng: import('../engine/rng.js').Rng, timeMs?: number, minWorlds?: number, maxWorlds?: number, signal?: AbortSignal, onProgress?: (n: number) => void }} options
 */
export async function chooseMonteCarlo(view, options) {
  const opts = { ...MC_DEFAULTS, ...options };
  const actions = legalActions(view);
  if (actions.length <= 1) return { action: actions[0], worlds: 0, values: [] };
  const me = view.pending.player;
  const hidden = hiddenCards(view, me);
  const totals = actions.map(() => 0);
  let worlds = 0;
  const start = now();
  let lastPause = start;

  while (worlds < opts.maxWorlds) {
    if (opts.signal?.aborted) throw new Error('Cancelled');
    if (worlds >= opts.minWorlds && now() - start > opts.timeMs) break;
    const world = determinize(view, me, opts.rng, hidden);
    const seed = nextInt(opts.rng, 4294967296);
    for (let i = 0; i < actions.length; i++) {
      const s = cloneState(world);
      applyActionInPlace(s, actions[i]);
      rollout(s, createRng(seed), opts.rolloutParams);
      totals[i] += utility(s, me, opts.winBonus);
    }
    worlds++;
    if (now() - lastPause > 12) {
      opts.onProgress?.(worlds);
      await pause();
      lastPause = now();
    }
  }
  const values = totals.map((t) => t / worlds);
  let best = 0;
  values.forEach((v, i) => {
    if (v > values[best]) best = i;
  });
  return { action: actions[best], worlds, values };
}
