// Which sounds and movements follow which events, and the player's settings for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planEffects } from '../js/ui/effects.js';
import { DEFAULT_EFFECTS, normalizeEffects, soundIsOn, SOUNDS } from '../js/ui/sounds.js';
import { applyAction, createGame, legalActions } from '../js/engine/game.js';
import { DEFAULT_RULES } from '../js/engine/rules.js';

test('effects: a day unfolds in order, with the card landing first', () => {
  const plan = planEffects([{ type: 'play', card: 3 }, { type: 'trickEnd' }, { type: 'score', streak: 2, points: 2 }, { type: 'power' }, { type: 'bank' }]);
  assert.deepEqual(plan.map((p) => p.kind), ['play', 'win', 'bank']);
  assert.ok(plan[0].at === 0 && plan[1].at > 0 && plan[2].at > plan[1].at);
});

test('effects: nothing plays for a declined replant or unchanged trumps, and shuffles happen once', () => {
  const plan = planEffects([{ type: 'recall', card: null }, { type: 'trumpChange', from: 1, to: 1 }, { type: 'reshuffle', player: 0 }, { type: 'reshuffle', player: 1 }]);
  assert.deepEqual(plan.map((p) => p.kind), ['shuffle']);
});

test('effects: every effect in a whole game has a sound the player can switch off', () => {
  let s = createGame({ seed: 7, rules: DEFAULT_RULES, players: ['A', 'B', 'C', 'D'].map((name) => ({ name })) });
  for (let i = 0; s.phase !== 'over' && i < 5000; i++) {
    const acts = legalActions(s);
    s = applyAction(s, acts[(i * 7) % acts.length]);
  }
  assert.equal(s.phase, 'over');
  const kinds = new Set(planEffects(s.log).map((p) => p.kind));
  for (const k of kinds) assert.ok(SOUNDS[k], k);
  assert.ok(kinds.has('crash') && kinds.has('play') && kinds.has('win'));
});

test('effects: settings switch single sounds, or all of them, and survive bad data', () => {
  const s = normalizeEffects({ sounds: { rot: false, turn: true, bogus: true }, volume: 400 });
  assert.equal(s.volume, 100);
  assert.equal(soundIsOn(s, 'rot'), false);
  assert.equal(soundIsOn(s, 'turn'), true);
  assert.equal(soundIsOn(s, 'play'), true);
  assert.equal('bogus' in s.sounds, false);
  assert.equal(soundIsOn({ ...s, sound: false }, 'play'), false);
  assert.deepEqual(normalizeEffects('junk'), { ...DEFAULT_EFFECTS });
  assert.deepEqual(normalizeEffects(null), { ...DEFAULT_EFFECTS });
});
