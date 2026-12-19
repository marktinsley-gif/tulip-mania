// Play computer players against each other, for testing and balancing.

import { applyActionInPlace, createGame, legalActions, viewFor } from '../js/engine/game.js';
import { createRng, nextInt } from '../js/engine/rng.js';
import { determinize, hiddenCards } from '../js/ai/determinize.js';
import { chooseHeuristic, DEFAULT_PARAMS } from '../js/ai/heuristic.js';
import { chooseMonteCarlo } from '../js/ai/montecarlo.js';
import { BOT_LEVELS } from '../js/ai/bots.js';

/**
 * A player spec: 'random', 'easy', 'normal', { level: 'heuristic', params },
 * or { level: 'hard', worlds } (a fixed number of imagined deals, so runs are repeatable).
 */
export async function decide(spec, view, rng) {
  const actions = legalActions(view);
  if (actions.length === 1) return actions[0];
  const s = typeof spec === 'string' ? { level: spec } : spec;
  if (s.level === 'random') return actions[nextInt(rng, actions.length)];
  if (s.level === 'hard') {
    const worlds = s.worlds ?? 40;
    const r = await chooseMonteCarlo(view, { rng, timeMs: 0, minWorlds: worlds, maxWorlds: worlds, ...(s.mc ?? {}) });
    return r.action;
  }
  const params = s.params ?? BOT_LEVELS[s.level]?.params ?? DEFAULT_PARAMS;
  const me = view.pending.player;
  const hidden = hiddenCards(view, me);
  const worlds = [];
  const count = view.pending.type === 'play' ? Math.min(16, params.samples) : 1;
  for (let i = 0; i < count; i++) worlds.push(determinize(view, me, rng, hidden));
  return chooseHeuristic(view, actions, worlds, params, rng);
}

/** Play one game. `specs` gives each seat's player. */
export async function playGame(specs, seed, rules = {}) {
  const state = createGame({ players: specs.map((_, i) => ({ name: `Seat ${i + 1}`, kind: 'bot' })), seed, rules });
  const rng = createRng(`bots-${seed}`);
  while (state.phase !== 'over') {
    const p = state.pending.player;
    const action = await decide(specs[p], viewFor(state, p), rng);
    applyActionInPlace(state, action);
  }
  return { state };
}

/**
 * Play many games, rotating which seat each player sits in.
 * @returns per player: average score, wins (shared wins split), and games
 */
export async function tournament(specs, games, { seedBase = 1, rules = {}, onGame } = {}) {
  const n = specs.length;
  const totals = specs.map(() => ({ score: 0, wins: 0, games: 0 }));
  for (let g = 0; g < games; g++) {
    const shift = g % n;
    const seated = specs.map((_, i) => specs[(i + shift) % n]);
    const { state } = await playGame(seated, seedBase + Math.floor(g / n), rules);
    state.players.forEach((p, seat) => {
      const who = (seat + shift) % n;
      totals[who].score += p.score;
      totals[who].games++;
      if (state.result.winners.includes(seat)) totals[who].wins += 1 / state.result.winners.length;
    });
    onGame?.(state, g);
  }
  return totals.map((t) => ({ avgScore: t.score / t.games, winRate: t.wins / t.games, games: t.games }));
}
