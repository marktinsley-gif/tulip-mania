import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, applyActionInPlace, checkInvariants, createGame, legalActions, viewFor } from '../js/engine/game.js';
import { createRng, nextInt } from '../js/engine/rng.js';
import { determinize } from '../js/ai/determinize.js';
import { DEFAULT_PARAMS, placeValues } from '../js/ai/heuristic.js';
import { chooseBotAction } from '../js/ai/bots.js';
import { tournament } from '../tools/arena.js';
import { suitOf } from '../js/engine/cards.js';
import { c, fourPlayers, scenario } from './helpers.js';

/** Random positions from random games, for property tests. */
function randomPositions(count, seed, rules = {}) {
  const rng = createRng(seed);
  const out = [];
  for (let g = 0; out.length < count; g++) {
    const s = createGame({ players: fourPlayers(), seed: `${seed}-${g}`, rules });
    const stop = nextInt(rng, 90);
    for (let i = 0; i < stop && s.phase !== 'over'; i++) {
      const acts = legalActions(s);
      applyActionInPlace(s, acts[nextInt(rng, acts.length)]);
    }
    if (s.phase !== 'over') out.push(s);
  }
  return out;
}

test('determinize: imagined deals agree with everything the player can see', () => {
  const rng = createRng(11);
  for (const s of randomPositions(150, 'det')) {
    const me = s.pending.player;
    const view = viewFor(s, me);
    const d = determinize(view, me, rng);
    assert.deepEqual(d.players[me].hand, s.players[me].hand, 'my hand is unchanged');
    d.players.forEach((p, i) => {
      assert.equal(p.hand.length, s.players[i].hand.length, 'hand sizes match');
      assert.deepEqual(p.discard, s.players[i].discard, 'discard piles are public');
    });
    assert.equal(d.market.deck.length, s.market.deck.length);
    assert.deepEqual(new Set(d.market.deck), new Set(s.market.deck), 'the market deck holds the same cards in some order');
    checkInvariants(d);
    // Cards a player was seen with, and has not discarded since, stay with them.
    for (let card = 0; card < 52; card++) {
      const owner = s.knowledge.owner[card];
      if (owner >= 0 && s.players[owner].hand.includes(card)) assert.ok(d.players[owner].hand.includes(card));
    }
  }
});

test('determinize: a player who showed out of a suit is not dealt unseen cards of it', () => {
  const rng = createRng(12);
  let checked = 0;
  for (const s of randomPositions(300, 'voids', { mustFollowSuit: true })) {
    const me = s.pending.player;
    const d = determinize(viewFor(s, me), me, rng);
    s.knowledge.voids.forEach((v, i) => {
      if (i === me) return;
      for (const card of d.players[i].hand) {
        if (v[suitOf(card)]) {
          // Only allowed for a card that is publicly known to be theirs (e.g. recalled).
          assert.equal(s.knowledge.owner[card], i);
        }
      }
      if (v.some(Boolean)) checked++;
    });
  }
  assert.ok(checked > 20, `voids were exercised (${checked})`);
});

test('bots never see hidden cards: positions that look the same get the same decision', async () => {
  // Two deals that differ only in which unseen cards Ben and Cas hold.
  const a = scenario({ hands: ['5H 2C 9D', '3H 4S 6C', '7H 2S 8C', '4H 5D 3C'], market: '8D 9C 10C JC', deck: 'QC KC AC', trump: 3 });
  const b = scenario({ hands: ['5H 2C 9D', '7H 2S 8C', '3H 4S 6C', '4H 5D 3C'], market: '8D 9C 10C JC', deck: 'QC AC KC', trump: 3 });
  assert.deepEqual(viewFor(a, 0), viewFor(b, 0));
  for (const level of ['easy', 'normal', 'hard']) {
    const x = await chooseBotAction(viewFor(a, 0), level, { rng: createRng(5), worlds: 12 });
    const y = await chooseBotAction(viewFor(b, 0), level, { rng: createRng(5), worlds: 12 });
    assert.deepEqual(x, y, level);
  }
});

test('bots always choose a legal action', async () => {
  const rng = createRng(3);
  for (const s of randomPositions(60, 'legal')) {
    for (const level of ['easy', 'normal', 'hard']) {
      const view = viewFor(s, s.pending.player);
      const action = await chooseBotAction(view, level, { rng, worlds: 3 });
      assert.doesNotThrow(() => applyAction(s, action), `${level} chose ${JSON.stringify(action)}`);
    }
  }
});

test('heuristic: rotting a weak card is worth something early and nothing at the end', () => {
  const early = scenario({ hands: ['2C 9H AS', '3H 4H 5H', '3C 4C 5C', '6H 7H 8H'], market: '8C 9C 10C JC', deck: 'QC KC QD KD AD 8D 9D 10D JD', trump: 3 });
  const late = scenario({ hands: ['2C 9H AS', '3H 4H 5H', '3C 4C 5C', '6H 7H 8H'], market: '8C 9C 10C JC', deck: '', trump: 3, rules: { endCondition: 'marketEmpty' } });
  const rotTwoEarly = placeValues(early, 0, c('2C'), DEFAULT_PARAMS)[3];
  const rotTwoLate = placeValues(late, 0, c('2C'), DEFAULT_PARAMS)[3];
  const rotAceEarly = placeValues(early, 0, c('AS'), DEFAULT_PARAMS)[3];
  assert.ok(rotTwoEarly > 0, 'losing a 2 early thins the deck');
  assert.equal(rotTwoLate, 0, 'deck changes are worthless when no tricks remain');
  assert.ok(rotAceEarly < 0, 'losing the Ace of trumps hurts');
});

test('heuristic: a player with one card left values the rescue highly', () => {
  const s = scenario({ hands: ['2C', '3H 4H 5H', '3C 4C 5C', '6H 7H 8H'], market: '8C 9C 10C AS', deck: 'QC KC QD KD AD', trump: 3 });
  const [, , , rot] = placeValues(s, 0, c('2C'), DEFAULT_PARAMS);
  assert.ok(rot > 1, `rotting the last card for the Ace of trumps is valuable (${rot})`);
});

test('heuristic: with the market gone, ending the game is welcome when leading and unwelcome when behind', () => {
  const ahead = scenario({ hands: ['2C', '3H 4H 5H', '3C 4C 5C', '6H 7H 8H'], market: '', deck: '', trump: 3, scores: [9, 2, 2, 2] });
  const behind = scenario({ hands: ['2C', '3H 4H 5H', '3C 4C 5C', '6H 7H 8H'], market: '', deck: '', trump: 3, scores: [1, 9, 2, 2] });
  const [, , rot3a, rot4a] = placeValues(ahead, 0, c('2C'), DEFAULT_PARAMS);
  const [, , , rot4b] = placeValues(behind, 0, c('2C'), DEFAULT_PARAMS);
  assert.ok(rot4a > 0 && rot3a > 0, 'the leader is happy to end it');
  assert.ok(rot4b < 0, 'a trailing player wants to play on');
});

test('strength: the rule-of-thumb bot clearly beats random play', async () => {
  const r = await tournament(['normal', 'random', 'random', 'random'], 80, { seedBase: 300 });
  assert.ok(r[0].winRate > 0.45, `normal win rate ${r[0].winRate}`);
});

test('strength: the hard bot beats the rule-of-thumb bot', async () => {
  const r = await tournament([{ level: 'hard', worlds: 16 }, 'normal', 'normal', 'normal'], 16, { seedBase: 400 });
  assert.ok(r[0].winRate > 0.35, `hard win rate ${r[0].winRate}`);
});
