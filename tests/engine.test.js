import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankOf, suitOf, cardLabel, orderKey, cardName } from '../js/engine/cards.js';
import { createRng, nextInt } from '../js/engine/rng.js';
import {
  applyAction,
  applyActionInPlace,
  buyChoiceCount,
  checkInvariants,
  createGame,
  IllegalActionError,
  legalActions,
  legalPlays,
  rankPlays,
  scorePosition,
  viewFor,
} from '../js/engine/game.js';
import { c, cs, fourPlayers, playTrick, scenario } from './helpers.js';
import { TARGET_SCORES, normalizeRules } from '../js/engine/rules.js';

test('cards: ids, names and the agreed order', () => {
  assert.equal(cardLabel(c('QH')), 'Q♥\uFE0E');
  assert.equal(cardName(c('10C')), '10 of clubs');
  assert.equal(cardName(c('AS')), 'Ace of spades');
  assert.equal(rankOf(c('AS')), 14);
  assert.equal(suitOf(c('2D')), 1);
  // Rank first, then suit: clubs < diamonds < hearts < spades.
  assert.ok(orderKey(c('8S')) < orderKey(c('9C')));
  assert.ok(orderKey(c('9C')) < orderKey(c('9D')));
  assert.ok(orderKey(c('9H')) < orderKey(c('9S')));
});

test('setup: each player gets 6 random cards from 2 to 7; the market holds 8 to Ace', () => {
  const s = createGame({ players: fourPlayers(), seed: 42 });
  checkInvariants(s);
  for (const p of s.players) {
    assert.equal(p.hand.length, 6);
    assert.ok(p.hand.every((x) => rankOf(x) <= 7));
    assert.equal(p.discard.length, 0);
    assert.equal(p.score, 0);
  }
  assert.equal(s.market.faceUp.length, 4);
  assert.equal(s.market.deck.length, 24);
  assert.ok([...s.market.faceUp, ...s.market.deck].every((x) => rankOf(x) >= 8));
  const keys = s.market.faceUp.map(orderKey);
  assert.deepEqual(keys, [...keys].sort((a, b) => a - b), 'market is sorted lowest first');
  assert.ok(s.trump >= 0 && s.trump <= 3);
  assert.equal(s.pending.type, 'play');
  assert.equal(s.trickNumber, 1);
});

test('setup: the same seed gives the same game, a different seed a different deal', () => {
  const a = createGame({ players: fourPlayers(), seed: 'abc' });
  const b = createGame({ players: fourPlayers(), seed: 'abc' });
  const d = createGame({ players: fourPlayers(), seed: 'abd' });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.players.map((p) => p.hand), d.players.map((p) => p.hand));
});

test('setup: starting deck size changes which ranks are dealt', () => {
  const s = createGame({ players: fourPlayers(), seed: 3, rules: { startingDeckSize: 5 } });
  assert.ok(s.players.every((p) => p.hand.length === 5 && p.hand.every((x) => rankOf(x) <= 6)));
  assert.equal(s.market.deck.length, 52 - 20 - 4);
  checkInvariants(s);
});

test('rules: invalid options are rejected', () => {
  assert.throws(() => createGame({ players: fourPlayers().slice(0, 3), seed: 1 }));
  assert.throws(() => createGame({ players: fourPlayers(), seed: 1, rules: { startingDeckSize: 12 } }));
  assert.throws(() => createGame({ players: fourPlayers(), seed: 1, rules: { suitPowers: 'odd' } }));
  assert.throws(() => createGame({ players: fourPlayers(), seed: 1, rules: { startingTrump: 7 } }));
});

test('play: you must follow the led suit when you can', () => {
  const s0 = scenario({ hands: ['5H 2C', '9H 3C', '4S 6S', '7C 8D'] });
  const s1 = applyAction(s0, { type: 'play', player: 0, card: c('5H') });
  assert.deepEqual(legalPlays(s1, 1), [c('9H')]);
  assert.throws(() => applyAction(s1, { type: 'play', player: 1, card: c('3C') }), IllegalActionError);
  const s2 = applyAction(s1, { type: 'play', player: 1, card: c('9H') });
  // Player 2 has no hearts, so may play anything.
  assert.deepEqual(new Set(legalPlays(s2, 2)), new Set(cs('4S 6S')));
});

test('play: with "must follow suit" off, any card may be played', () => {
  const s0 = scenario({ hands: ['5H 2C', '9H 3C', '4S 6S', '7C 8D'], rules: { mustFollowSuit: false } });
  const s1 = applyAction(s0, { type: 'play', player: 0, card: c('5H') });
  assert.equal(legalPlays(s1, 1).length, 2);
});

test('play: only the pending player may act, and only with a card they hold', () => {
  const s0 = scenario({ hands: ['5H 2C', '9H 3C', '4S 6S', '7C 8D'] });
  assert.throws(() => applyAction(s0, { type: 'play', player: 1, card: c('9H') }), /decision/);
  assert.throws(() => applyAction(s0, { type: 'play', player: 0, card: c('9H') }), /not in your hand/);
  assert.throws(() => applyAction(s0, { type: 'buy', player: 0, card: c('9H') }), /Expected/);
  assert.throws(() => applyAction(s0, null), IllegalActionError);
});

test('placement: trumps beat the led suit, which beats any other suit', () => {
  // Trump is spades. Ann leads 5H.
  const s0 = scenario({ hands: ['5H 3D', '9H 4D', '2S 5D', '7C 6D'], market: '8C 9C 10C JC', deck: 'QC KC', trump: 3 });
  const s1 = playTrick(applyAction, s0, ['5H', '9H', '2S', '7C']);
  assert.deepEqual(s1.lastTrick.placements, [2, 1, 0, 3]);
});

test('placement: off-suit cards rank by rank, then by suit order when ranks tie', () => {
  const s0 = scenario({ hands: ['5H 3D', '8C 4D', '8D 5D', '3H 6D'], market: '8S 9C 10C JC', deck: 'QC KC', trump: 3 });
  const s1 = playTrick(applyAction, s0, ['5H', '8C', '8D', '3H']);
  // 5H led (1st), 3H follows (2nd), then 8D beats 8C on suit order.
  assert.deepEqual(s1.lastTrick.placements, [0, 3, 2, 1]);
});

test('placement: a higher off-suit rank beats a lower one whatever the suits', () => {
  const s0 = scenario({ hands: ['5H 3D', '9C 4D', '6S 5D', '2H 6D'], market: '8S 9D 10C JC', deck: 'QC KC', trump: 1 });
  // Trump is diamonds, nobody plays one. 9C and 6S are both off-suit.
  const s1 = playTrick(applyAction, s0, ['5H', '9C', '6S', '2H']);
  assert.deepEqual(s1.lastTrick.placements, [0, 3, 1, 2]);
});

test('placement: with no trumps, the led suit wins', () => {
  const s0 = scenario({ hands: ['5H 3D', '9S 4D', 'AS 5D', '2H 6D'], market: '8S 9D 10C JC', deck: 'QC KC', trump: null });
  const s1 = playTrick(applyAction, s0, ['5H', '9S', 'AS', '2H']);
  assert.equal(s1.lastTrick.placements[0], 0);
  assert.equal(s1.lastTrick.placements[1], 3);
});

test('rewards: winner scores on a streak that resets when broken', () => {
  // Trump is spades; Ann holds the top spades and wins twice, then loses.
  let s = scenario({
    hands: ['AS KS 2C 9D', '3H 4H 5H 6H', '3C 4C 5C 6C', '7H 8H 9H 10H'],
    market: '8C 9C 10C JC',
    deck: 'QC KC AC QD KD AD 8D',
    trump: 3,
  });
  s = playTrick(applyAction, s, { 0: 'AS', 1: '3H', 2: '3C', 3: '7H' });
  assert.equal(s.players[0].score, 1);
  s = finishDecisions(s);
  s = playTrick(applyAction, s, { 0: 'KS', 1: '4H', 2: '4C', 3: '8H' });
  assert.equal(s.players[0].score, 3, 'second win in a row scores 2');
  assert.equal(s.players[0].streak, 2);
  s = finishDecisions(s);
  s = playTrick(applyAction, s, { 0: '2C', 1: '5H', 2: '5C', 3: '9H' });
  // Ann led 2C; Cas's 5C wins clubs.
  assert.equal(s.players[0].streak, 0);
  assert.equal(s.players[2].streak, 1);
  assert.equal(s.players[2].score, 1);
});

/** Resolve any pending non-play decisions with their first legal choice. */
function finishDecisions(s) {
  while (s.pending && s.pending.type !== 'play') s = applyAction(s, legalActions(s)[0]);
  return s;
}

test('2nd place: diamonds bank a point (original powers)', () => {
  const s0 = scenario({ hands: ['5H 2C', '3D 4C', '6H 5C', '4H 6C'], market: '8C 9C 10C JC', deck: 'QC KC', trump: 3 });
  const s1 = playTrick(applyAction, s0, ['5H', '3D', '6H', '4H']);
  // 6H 1st (Cas), 5H 2nd (Ann, hearts power = recall), 4H 3rd, 3D 4th.
  assert.equal(s1.pending.type, 'recall');
  assert.equal(s1.pending.player, 0);

  const t0 = scenario({ hands: ['9D 2C', '3D 4C', '6H 5C', '4H 6C'], market: '8C 9C 10C JC', deck: 'QC KC', trump: 3 });
  const t1 = playTrick(applyAction, t0, ['9D', '3D', '6H', '4H']);
  // Led diamonds: 9D 1st (Ann), 3D 2nd (Ben, diamonds = bank), 6H 3rd, 4H 4th.
  assert.equal(t1.players[1].score, 1);
  assert.equal(t1.pending.type, 'buy');
  assert.equal(t1.pending.player, 2);
});

test('2nd place: clubs change trumps and spades lead next (original powers)', () => {
  const s0 = scenario({ hands: ['9C 2H', '3C 4H', '6D 5H', '4D 6H'], market: '8D 9D 10D JD', deck: 'QD KD', trump: 3 });
  const s1 = playTrick(applyAction, s0, ['9C', '3C', '6D', '4D']);
  assert.equal(s1.pending.type, 'chooseTrump');
  assert.equal(s1.pending.player, 1);
  const s2 = applyAction(s1, { type: 'chooseTrump', player: 1, suit: 2 });
  assert.equal(s2.trump, 2);

  const t0 = scenario({ hands: ['9S 2H', '3S 4H', '6D 5H', '4D 6H'], market: '8D 9D 10D JD', deck: 'QD KD', trump: 0 });
  let t1 = playTrick(applyAction, t0, ['9S', '3S', '6D', '4D']);
  t1 = finishDecisions(t1);
  assert.equal(t1.pending.type, 'play');
  assert.equal(t1.pending.player, 1, 'Ben (2nd with a spade) leads the next trick');
});

test('2nd place: the swapped powers give clubs the lead and spades the trump choice', () => {
  const rules = { suitPowers: 'swapped' };
  const s0 = scenario({ hands: ['9C 2H', '3C 4H', '6D 5H', '4D 6H'], market: '8D 9D 10D JD', deck: 'QD KD', trump: 3, rules });
  let s1 = playTrick(applyAction, s0, ['9C', '3C', '6D', '4D']);
  s1 = finishDecisions(s1);
  assert.equal(s1.pending.player, 1);

  const t0 = scenario({ hands: ['9S 2H', '3S 4H', '6D 5H', '4D 6H'], market: '8D 9D 10D JD', deck: 'QD KD', trump: 0, rules });
  const t1 = playTrick(applyAction, t0, ['9S', '3S', '6D', '4D']);
  assert.equal(t1.pending.type, 'chooseTrump');
});

test('2nd place: hearts recall a card from the discard pile, which can stop a reshuffle', () => {
  // Clubs are trumps. 9H 1st (Ann), 3H 2nd (Ben, recall), 6D 3rd (Cas buys), 4D 4th (Dee rots).
  const t0 = scenario({ hands: ['9H', '3H', '6D', '4D'], discards: ['2C', 'QS 5C', '7D', '8D'], market: '8C 9C 10C JC', deck: 'QC KC', trump: 0 });
  let t1 = playTrick(applyAction, t0, ['9H', '3H', '6D', '4D']);
  assert.equal(t1.pending.type, 'recall');
  const options = legalActions(t1).map((a) => a.card);
  assert.deepEqual(new Set(options), new Set([...cs('QS 5C 3H'), null]));
  t1 = applyAction(t1, { type: 'recall', player: 1, card: c('QS') });
  t1 = finishDecisions(t1);
  // Ben's hand held only the recalled QS, so he did not reshuffle.
  assert.deepEqual(t1.players[1].hand, [c('QS')]);
  assert.deepEqual(new Set(t1.players[1].discard), new Set(cs('5C 3H')));
  // Ann's hand was empty, so her discard became her new hand.
  assert.deepEqual(new Set(t1.players[0].hand), new Set(cs('2C 9H')));
  assert.equal(t1.players[0].discard.length, 0);
});

test('3rd place: buy choice is limited by score position, ties counting as the worse place', () => {
  // Scores 4/2/2/0 before the trick. Ann wins (5), Dee 2nd with a heart, Ben 3rd.
  const s0 = scenario({
    hands: ['9H 2C', '5D 3C', '4D 4C', '3H 5C'],
    market: '8C 9C 10C JC',
    deck: 'QC KC',
    trump: 0,
    scores: [4, 2, 2, 0],
  });
  assert.equal(scorePosition(s0, 0), 1);
  assert.equal(scorePosition(s0, 1), 3);
  assert.equal(scorePosition(s0, 2), 3);
  assert.equal(scorePosition(s0, 3), 4);
  assert.deepEqual([0, 1, 2, 3].map((p) => buyChoiceCount(s0, p)), [4, 2, 2, 1]);

  let s1 = playTrick(applyAction, s0, ['9H', '5D', '4D', '3H']);
  // 9H 1st, 3H 2nd (Dee), 5D 3rd (Ben), 4D 4th (Cas).
  s1 = applyAction(s1, { type: 'recall', player: 3, card: null });
  assert.equal(s1.pending.type, 'buy');
  assert.equal(s1.pending.player, 1);
  assert.deepEqual(s1.pending.choices, cs('8C 9C'));
  assert.throws(() => applyAction(s1, { type: 'buy', player: 1, card: c('JC') }), /may not take/);
  s1 = applyAction(s1, { type: 'buy', player: 1, card: c('9C') });
  assert.ok(s1.players[1].discard.includes(c('9C')));
  assert.equal(s1.market.faceUp.length, 4, 'the gap is refilled');
  assert.equal(s1.market.deck.length, 1);
  assert.ok(s1.market.faceUp.includes(c('KC')), 'refilled from the top of the market deck');
});

test('4th place: the played card rots and leaves the game', () => {
  const s0 = scenario({ hands: ['9H 2C', '5D 3C', '4D 4C', '3H 5C'], market: '8C 9C 10C JC', deck: 'QC KC', trump: 0 });
  let s1 = playTrick(applyAction, s0, ['9H', '5D', '4D', '3H']);
  s1 = finishDecisions(s1);
  assert.ok(s1.trash.includes(c('4D')));
  assert.ok(!s1.players[2].hand.includes(c('4D')) && !s1.players[2].discard.includes(c('4D')));
  checkInvariants(s1);
});

test('3rd place: three players tied last all count as 4th', () => {
  const s0 = scenario({ hands: ['9H 2C', '5H 3C', '4D 4C', '3D'], market: '8C 9C 10C AS', deck: 'QC KC', trump: 0, scores: [0, 0, 0, 0] });
  let s1 = playTrick(applyAction, s0, ['9H', '5H', '4D', '3D']);
  // Ann 1st, Ben 2nd (recall), Cas 3rd, Dee 4th with her only card.
  s1 = applyAction(s1, { type: 'recall', player: 1, card: null });
  assert.equal(s1.pending.player, 2);
  // After Ann scores, Ben, Cas and Dee are tied on 0, so all count as 4th: only the lowest card.
  assert.deepEqual(s1.pending.choices, cs('8C'));
});

test('4th place rescue: the emptied player may take any face-up card', () => {
  const s0 = scenario({ hands: ['9H 2C', '5H 3C', '4D 4C', '3D'], market: '8C 9C 10C AS', deck: 'QC KC', trump: 0, scores: [0, 5, 3, 0] });
  let s1 = playTrick(applyAction, s0, ['9H', '5H', '4D', '3D']);
  s1 = applyAction(s1, { type: 'recall', player: 1, card: null });
  s1 = applyAction(s1, legalActions(s1)[0]); // Cas buys
  assert.equal(s1.pending.type, 'buy');
  assert.equal(s1.pending.reason, 'rescue');
  assert.equal(s1.pending.player, 3);
  assert.equal(s1.pending.choices.length, 4);
  s1 = applyAction(s1, { type: 'buy', player: 3, card: c('AS') });
  assert.deepEqual(s1.players[3].hand, [c('AS')], 'the rescued card becomes her new hand');
  assert.equal(s1.players[3].stats.rescues, 1);
  checkInvariants(s1);
});

test('4th place rescue: the "lowest" variant only offers the cheapest card', () => {
  const s0 = scenario({ hands: ['9H 2C', '5H 3C', '4D 4C', '3D'], market: '8C 9C 10C AS', deck: 'QC KC', trump: 0, scores: [0, 5, 3, 0], rules: { rescueChoice: 'lowest' } });
  let s1 = playTrick(applyAction, s0, ['9H', '5H', '4D', '3D']);
  s1 = applyAction(s1, { type: 'recall', player: 1, card: null });
  s1 = applyAction(s1, legalActions(s1)[0]);
  assert.deepEqual(s1.pending.choices.length, 1);
});

test('end (market variant): the game ends after the trick in which a bought card cannot be replaced', () => {
  const s0 = scenario({ hands: ['9H 2C', '5D 3C', '4D 4C', '3H 5C'], market: '8C 9C 10C JC', deck: '', trump: 0, scores: [3, 0, 0, 0], rules: { endCondition: 'marketEmpty' } });
  let s1 = playTrick(applyAction, s0, ['9H', '5D', '4D', '3H']);
  s1 = applyAction(s1, { type: 'recall', player: 3, card: null });
  s1 = applyAction(s1, legalActions(s1)[0]);
  assert.equal(s1.phase, 'over');
  assert.equal(s1.pending, null);
  assert.deepEqual(s1.result.winners, [0]);
  assert.equal(s1.result.scores[0], 4);
  assert.throws(() => applyAction(s1, { type: 'play', player: 0, card: c('2C') }), /over/);
});

test('end: equal top scores share the win', () => {
  const s0 = scenario({ hands: ['9H 2C', '5D 3C', '4D 4C', '3H 5C'], market: '8C 9C 10C JC', deck: '', trump: 0, scores: [0, 1, 0, 0], rules: { endCondition: 'marketEmpty' } });
  let s1 = playTrick(applyAction, s0, ['9H', '5D', '4D', '3H']);
  s1 = applyAction(s1, { type: 'recall', player: 3, card: null });
  s1 = applyAction(s1, legalActions(s1)[0]);
  assert.deepEqual(s1.result.winners, [0, 1]);
});

test('end (default): an empty market deck does not end the game; the face-up cards can still be bought', () => {
  const s0 = scenario({ hands: ['9H 2C', '5D 3C', '4D 4C', '3H 5C'], market: '8C 9C 10C JC', deck: '', trump: 0, scores: [3, 0, 0, 0] });
  let s1 = playTrick(applyAction, s0, ['9H', '5D', '4D', '3H']);
  s1 = applyAction(s1, { type: 'recall', player: 3, card: null });
  s1 = applyAction(s1, legalActions(s1)[0]);
  assert.equal(s1.phase, 'playing');
  assert.equal(s1.market.faceUp.length, 3, 'the gap is not refilled');
  assert.ok(s1.log.some((e) => e.type === 'marketDeckEmpty'));
  checkInvariants(s1);
});

test('end (default): with no market cards left, 3rd place\'s card rots too', () => {
  const s0 = scenario({ hands: ['9H 2C', '5D 3C', '4D 4C', '3H 5C'], market: '', deck: '', trump: 0 });
  let s1 = playTrick(applyAction, s0, ['9H', '5D', '4D', '3H']);
  // 9H 1st (Ann), 3H 2nd (Dee, replant), 5D 3rd (Ben), 4D 4th (Cas).
  s1 = applyAction(s1, { type: 'recall', player: 3, card: null });
  assert.equal(s1.phase, 'playing');
  assert.ok(s1.trash.includes(c('5D')), "Ben's card rotted");
  assert.ok(s1.trash.includes(c('4D')), "Cas's card rotted");
  assert.deepEqual(s1.players[1].hand, [c('3C')]);
  assert.equal(s1.lastTrick.thirdRotted, true);
  assert.ok(s1.log.some((e) => e.type === 'rot' && e.place === 3));
  checkInvariants(s1);
});

test('end (default): the game ends after the day in which a player runs out of cards', () => {
  const s0 = scenario({ hands: ['9H 2C', '5D', '4D 4C', '3H 5C'], market: '', deck: '', trump: 0, scores: [2, 0, 5, 0] });
  let s1 = playTrick(applyAction, s0, ['9H', '5D', '4D', '3H']);
  s1 = applyAction(s1, { type: 'recall', player: 3, card: null });
  assert.equal(s1.phase, 'over');
  assert.equal(s1.result.reason, 'deckEmpty');
  assert.deepEqual(s1.result.emptied, [1]);
  assert.deepEqual(s1.result.winners, [2], 'the highest score wins, not the player who ran out');
});

test('end (default): while market cards remain, rotting your last card still gives a fresh start', () => {
  const s0 = scenario({ hands: ['9H 2C', '5H 3C', '4D 4C', '3D'], market: '8C', deck: '', trump: 0, scores: [0, 5, 3, 0] });
  let s1 = playTrick(applyAction, s0, ['9H', '5H', '4D', '3D']);
  s1 = applyAction(s1, { type: 'recall', player: 1, card: null });
  s1 = applyAction(s1, legalActions(s1)[0]); // Cas buys the last market card
  // Market now empty, so Dee's last card rots with no fresh start, and the game ends.
  assert.equal(s1.phase, 'over');
  assert.deepEqual(s1.result.emptied, [3]);
});

test('knowledge: failing to follow suit marks a public void until the next reshuffle', () => {
  const s0 = scenario({ hands: ['9H 2C', '5D 3C', '4H 4C', '3H 5C'], market: '8C 9C 10C JC', deck: 'QC KC AC', trump: 0 });
  const s1 = playTrick(applyAction, s0, ['9H', '5D', '4H', '3H']);
  assert.equal(s1.knowledge.voids[1][2], true, 'Ben showed out of hearts');
  assert.equal(s1.knowledge.voids[0][2], false);
  assert.equal(s1.knowledge.owner[c('5D')], 1);
});

test('views: other hands and the market deck are hidden', () => {
  const s = createGame({ players: fourPlayers(), seed: 9 });
  const v = viewFor(s, 2);
  assert.deepEqual(v.players[2].hand, s.players[2].hand);
  for (const i of [0, 1, 3]) {
    assert.equal(v.players[i].hand, null);
    assert.equal(v.players[i].handCount, 6);
  }
  assert.equal(v.market.deck, null);
  assert.equal(v.market.deckCount, 24);
  assert.equal(v.rng, null);
  assert.ok(!JSON.stringify(v).includes('"deck":['));
  const spectator = viewFor(s, null);
  assert.ok(spectator.players.every((p) => p.hand === null));
});

test('applyAction does not change the state it was given', () => {
  const s = createGame({ players: fourPlayers(), seed: 5 });
  const before = JSON.stringify(s);
  applyAction(s, legalActions(s)[0]);
  assert.equal(JSON.stringify(s), before);
});

test('random games: every card stays accounted for, and every game ends', () => {
  const rng = createRng(2026);
  const lengths = [];
  const deckEnd = [];
  for (let g = 0; g < 400; g++) {
    const rules = {
      startingDeckSize: [4, 5, 6, 6, 6, 7, 8][g % 7],
      suitPowers: g % 2 ? 'swapped' : 'original',
      startingTrump: g % 5 === 0 ? 'none' : 'random',
      rescueChoice: g % 3 === 0 ? 'lowest' : 'any',
      endCondition: /** @type {const} */ (['marketEmpty', 'deckEmpty', 'targetScore', 'targetScore'][g % 4]),
      rotting: g % 4 === 3 || (g % 4 === 0 && g % 8 === 0) ? 'optional' : 'forced',
      gameLength: ['short', 'medium', 'long'][g % 3],
    };
    const s = createGame({ players: fourPlayers(), seed: g, rules });
    let steps = 0;
    while (s.phase !== 'over') {
      const acts = legalActions(s);
      assert.ok(acts.length > 0, 'a pending decision always has a legal action');
      applyActionInPlace(s, acts[nextInt(rng, acts.length)]);
      checkInvariants(s);
      if (++steps > 5000) throw new Error('game did not end');
    }
    assert.ok(s.result.winners.length >= 1);
    if (rules.endCondition === 'marketEmpty') {
      const totalCards = s.players.reduce((n, p) => n + p.hand.length + p.discard.length, 0);
      assert.ok(totalCards >= 4);
      if (rules.startingDeckSize === 6) lengths.push(s.trickNumber);
    } else if (rules.endCondition === 'targetScore') {
      const target = TARGET_SCORES[rules.gameLength];
      assert.ok(s.result.reason === 'target' ? s.players.some((p) => p.score >= target) : s.result.reason === 'deckEmpty' && rules.rotting === 'forced');
      if (rules.rotting === 'optional') assert.ok(s.players.every((p) => p.hand.length + p.discard.length > 0), 'nobody runs out when rotting is optional');
    } else {
      assert.ok(s.players.some((p) => p.hand.length + p.discard.length === 0), 'someone ran out');
      if (rules.startingDeckSize === 6) deckEnd.push(s.trickNumber);
    }
  }
  const avgDeckEnd = deckEnd.reduce((a, b) => a + b, 0) / deckEnd.length;
  assert.ok(avgDeckEnd > 26, `the new ending plays on past the market (average ${avgDeckEnd})`);
  // With 6-card decks the market deck holds 24, so games last about 25 tricks
  // (fewer when rescues take extra cards).
  const avg = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  assert.ok(avg > 20 && avg <= 25, `average length ${avg}`);
});

test('saved games survive a JSON round trip', () => {
  const s = createGame({ players: fourPlayers(), seed: 77 });
  let t = s;
  for (let i = 0; i < 30; i++) t = applyAction(t, legalActions(t)[0]);
  const copy = JSON.parse(JSON.stringify(t));
  checkInvariants(copy);
  const a = applyAction(t, legalActions(t)[0]);
  const b = applyAction(copy, legalActions(copy)[0]);
  assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
});

// ---------------------------------------------------------------- optional rotting and the target score

const NEW_RULES = { rotting: 'optional', endCondition: 'targetScore', gameLength: 'short' };

function toLastPlaceChoice(rules = NEW_RULES, hand3 = '3D 6C') {
  const s0 = scenario({ hands: ['9H 2C', '5H 3C', '4D 4C', hand3], market: '8C 9C 10C AS', deck: 'QC KC', trump: 0, rules });
  let s = playTrick(applyAction, s0, ['9H', '5H', '4D', '3D']);
  s = applyAction(s, { type: 'recall', player: 1, card: null });
  s = applyAction(s, legalActions(s)[0]); // 3rd buys
  return s;
}

test('optional rotting: last place may let their card rot', () => {
  const s = toLastPlaceChoice();
  assert.deepEqual(s.pending, { type: 'rot', player: 3, card: c('3D') });
  assert.equal(legalActions(s).length, 2);
  const after = applyAction(s, { type: 'rot', player: 3, rot: true });
  assert.ok(after.trash.includes(c('3D')));
  assert.ok(!after.players[3].discard.includes(c('3D')));
  assert.equal(after.players[3].stats.rotted, 1);
  checkInvariants(after);
});

test('optional rotting: last place may keep their card', () => {
  const s = toLastPlaceChoice();
  const after = applyAction(s, { type: 'rot', player: 3, rot: false });
  assert.ok(after.players[3].discard.includes(c('3D')) || after.players[3].hand.includes(c('3D')));
  assert.ok(!after.trash.includes(c('3D')));
  assert.equal(after.lastTrick.fourthKept, true);
  assert.equal(after.log.filter((e) => e.type === 'keep').length, 1);
  checkInvariants(after);
});

test('optional rotting: a final card can never rot, and there is no fresh start', () => {
  const s = toLastPlaceChoice(NEW_RULES, '3D');
  assert.notEqual(s.pending?.type, 'rot');
  assert.notEqual(s.pending?.type, 'buy');
  assert.deepEqual(s.players[3].hand, [c('3D')], 'the kept card comes straight back as the new hand');
  assert.ok(s.log.some((e) => e.type === 'keep' && e.forced));
  assert.equal(s.phase, 'playing');
});

/** Settle the day's decisions: keep cards, no replanting, the first buy. */
function settle(s) {
  while (s.pending && s.pending.type !== 'play') {
    const p = s.pending;
    const a = p.type === 'rot' ? { type: 'rot', player: p.player, rot: false } : p.type === 'recall' ? { type: 'recall', player: p.player, card: null } : legalActions(s)[0];
    s = applyAction(s, a);
  }
  return s;
}

test('target score: the game ends after the day in which someone reaches it', () => {
  const s0 = scenario({ hands: ['9H 2C', '5D 3C', '4D 4C', '3S 5C'], market: '8C 9C 10C JC', deck: 'QC', trump: 0, scores: [14, 0, 0, 0], rules: NEW_RULES });
  let s = settle(playTrick(applyAction, s0, ['9H', '5D', '4D', '3S']));
  assert.equal(s.phase, 'over');
  assert.equal(s.result.reason, 'target');
  assert.deepEqual(s.result.winners, [0]);
  assert.equal(TARGET_SCORES.short, 15);
});

test('target score: once the market is empty, 3rd place gets nothing and keeps their card', () => {
  const s0 = scenario({ hands: ['9H 2C', '5D 3C', '4D 4C', '3S 5C'], market: '', deck: '', trump: 0, rules: NEW_RULES });
  const s = playTrick(applyAction, s0, ['9H', '5D', '4D', '3S']);
  assert.ok(s.log.some((e) => e.type === 'noBuy' && e.player === 2));
  assert.ok(s.players[2].discard.includes(c('4D')));
  assert.equal(s.pending.type, 'rot');
  checkInvariants(applyAction(s, { type: 'rot', player: 3, rot: true }));
});

test('rules: the run-out ending needs forced rotting', () => {
  assert.throws(() => normalizeRules({ rotting: 'optional', endCondition: 'deckEmpty' }));
  assert.doesNotThrow(() => normalizeRules({ rotting: 'optional', endCondition: 'marketEmpty' }));
  assert.equal(normalizeRules().endCondition, 'targetScore');
});

test('buyTies "higher": tied players count as the better place', () => {
  const base = { hands: ['9H 2C', '5D 3C', '4D 4C', '3H 5C'], market: '8C 9C 10C JC', deck: 'QC KC', trump: 0 };
  const s0 = scenario({ ...base, scores: [4, 3, 3, 1] });
  const up = { ...s0, rules: { ...s0.rules, buyTies: 'higher' } };
  assert.deepEqual([0, 1, 2, 3].map((p) => scorePosition(up, p)), [1, 2, 2, 4]);
  assert.deepEqual([0, 1, 2, 3].map((p) => buyChoiceCount(up, p)), [4, 3, 3, 1]);
  assert.deepEqual([0, 1, 2, 3].map((p) => buyChoiceCount(s0, p)), [4, 2, 2, 1]);
  const even = scenario({ ...base, scores: [0, 0, 0, 0] });
  const evenUp = { ...even, rules: { ...even.rules, buyTies: 'higher' } };
  assert.deepEqual([0, 1, 2, 3].map((p) => buyChoiceCount(evenUp, p)), [4, 4, 4, 4]);
  assert.deepEqual([0, 1, 2, 3].map((p) => buyChoiceCount(even, p)), [1, 1, 1, 1]);
});

test('two decks: every card is tracked, and every game ends', () => {
  const rng = createRng(77);
  for (let g = 0; g < 120; g++) {
    const rules = {
      decks: /** @type {const} */ (2),
      startingDeckSize: [8, 10, 12][g % 3],
      endCondition: /** @type {const} */ (g % 4 === 0 ? 'deckEmpty' : 'targetScore'),
      rotting: /** @type {const} */ (g % 4 === 0 ? 'forced' : 'optional'),
      gameLength: /** @type {const} */ (['short', 'medium', 'long'][g % 3]),
    };
    const s = createGame({ players: fourPlayers(), seed: `two-${g}`, rules });
    assert.equal(s.players[0].hand.length, rules.startingDeckSize);
    assert.equal(s.market.faceUp.length + s.market.deck.length, 104 - 4 * rules.startingDeckSize);
    let steps = 0;
    while (s.phase !== 'over') {
      const acts = legalActions(s);
      applyActionInPlace(s, acts[nextInt(rng, acts.length)]);
      checkInvariants(s);
      if (++steps > 20000) throw new Error('game did not end');
    }
  }
});

test('two decks: when identical cards meet, the one played first ranks higher', () => {
  const twin = 52 + c('9H');
  assert.equal(suitOf(twin), suitOf(c('9H')));
  assert.equal(rankOf(twin), 9);
  const plays = [{ player: 0, card: c('2H') }, { player: 1, card: twin }, { player: 2, card: c('9H') }, { player: 3, card: c('3H') }];
  const ranked = rankPlays(plays, 2, 0);
  assert.deepEqual(ranked.map((p) => p.player), [1, 2, 3, 0]);
  const swapped = rankPlays([plays[0], plays[2], plays[1], plays[3]], 2, 0);
  assert.deepEqual(swapped.map((p) => p.player), [2, 1, 3, 0]);
});

test('two decks: starting decks must take whole ranks', () => {
  assert.throws(() => createGame({ players: fourPlayers(), seed: 1, rules: { decks: 2, startingDeckSize: 9 } }), /even/);
});

test('followFrom: following suit becomes required once anyone reaches the threshold', () => {
  const base = { hands: ['9H 2C', '5H 3C', '4D 4C', '3H 5C'], market: '8C 9C 10C JC', deck: 'QC KC', trump: 0 };
  const rules = { mustFollowSuit: false, followFrom: 10 };
  let s = scenario({ ...base, scores: [9, 0, 0, 0], rules });
  s = applyAction(s, { type: 'play', player: 0, card: c('9H') });
  assert.deepEqual(legalPlays(s, 1).sort(), cs('5H 3C').sort());
  let t = scenario({ ...base, scores: [10, 0, 0, 0], rules });
  t = applyAction(t, { type: 'play', player: 0, card: c('9H') });
  assert.deepEqual(legalPlays(t, 1), cs('5H'));
});

test('trumpsNeedVoid: a trump from a hand holding the led suit is just an off-suit card', () => {
  // Clubs are trumps. Hearts led; Ben could follow but trumps with 2C; Dee has no hearts and trumps with 3C.
  const rules = { mustFollowSuit: false, trumpsNeedVoid: true };
  const s0 = scenario({ hands: ['9H 6D', '2C 5H', '4D 7S', '3C 8S'], market: '8C 9C 10C JC', deck: 'QC KC', trump: 0, rules });
  let s = applyAction(s0, { type: 'play', player: 0, card: c('9H') });
  s = applyAction(s, { type: 'play', player: 1, card: c('2C') });
  assert.equal(s.trick.plays[1].weak, true);
  s = applyAction(s, { type: 'play', player: 2, card: c('4D') });
  s = applyAction(s, { type: 'play', player: 3, card: c('3C') });
  // Dee's trump wins, Ann's heart is 2nd, then the off-suit 4D, then Ben's weak 2C.
  assert.deepEqual(s.lastTrick.placements, [3, 0, 2, 1]);
});

test('random games with followFrom and trumpsNeedVoid end with every card tracked', () => {
  const rng = createRng(99);
  for (let g = 0; g < 80; g++) {
    const rules = { followFrom: [0, 5, 10, 15][g % 4], trumpsNeedVoid: g % 2 === 0, gameLength: /** @type {const} */ (['short', 'medium', 'long'][g % 3]) };
    const s = createGame({ players: fourPlayers(), seed: `fv-${g}`, rules });
    while (s.phase !== 'over') {
      const acts = legalActions(s);
      applyActionInPlace(s, acts[nextInt(rng, acts.length)]);
      checkInvariants(s);
    }
  }
});

test('target score: the game ends at once, with no more choices that day', () => {
  const s0 = scenario({ hands: ['9H 2C', '5D 3C', '4D 4C', '3S 5C'], market: '8C 9C 10C JC', deck: 'QC', trump: 0, scores: [14, 0, 0, 0], rules: NEW_RULES });
  const s = playTrick(applyAction, s0, ['9H', '5D', '4D', '3S']);
  assert.equal(s.phase, 'over');
  assert.equal(s.pending, null);
  assert.equal(s.players[3].stats.bought + s.players[2].stats.bought, 0);
  checkInvariants(s);
});

test('followFrom: the change is announced once, before the next day starts', () => {
  const s0 = scenario({ hands: ['9H 2C 7D', '5D 3C 8D', '4D 4C 9D', '3S 5C 10D'], market: '8C 9C 10C JC', deck: 'QC KC', trump: 0, scores: [9, 0, 0, 0], rules: { mustFollowSuit: false, followFrom: 10, rotting: 'optional', endCondition: 'targetScore' } });
  let s = settle(playTrick(applyAction, s0, ['9H', '5D', '4D', '3S']));
  const i = s.log.findIndex((e) => e.type === 'followStart');
  assert.ok(i >= 0);
  assert.equal(s.log[i + 1].type, 'trickStart');
  assert.equal(s.log.filter((e) => e.type === 'followStart').length, 1);
});
