import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, createGame, legalActions, viewFor } from '../js/engine/game.js';
import { byteSize, fitMessage, guestView, logTail, makeCode, mergeLog, normalizeCode, packPublic, PRESENCE_LIMIT, unpackPublic } from '../js/net/wire.js';
import { handLabel, makeKeys, seal, sharedKey, unseal } from '../js/net/seal.js';
import { cleanAction, cleanName, GuestTable, HostTable } from '../js/net/table.js';
import { GameController } from '../js/ui/controller.js';
import { FakeHub } from './fake-room.js';

const players = (kinds = ['human', 'bot', 'bot', 'bot']) => kinds.map((kind, i) => ({ name: `P${i}`, kind, level: kind === 'human' ? null : 'normal' }));
const until = async (check, ms = 20000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

test('table codes are short, unambiguous and forgiving to type', () => {
  for (let i = 0; i < 200; i++) {
    const code = makeCode();
    assert.match(code, /^[A-HJKMNP-Z2-9]{5}$/);
    assert.equal(normalizeCode(` ${code.toLowerCase().slice(0, 2)}-${code.slice(2)} `), code);
  }
  assert.equal(normalizeCode('ABC'), null);
  assert.equal(normalizeCode('ABCD0'), null); // 0 is never used, so this is a typo
});

test('the public view hides every hand and the seed, and unpacks to what a player sees', () => {
  let s = createGame({ seed: 11, players: players() });
  for (let i = 0; i < 40; i++) s = applyAction(s, legalActions(s)[0]);
  const packed = packPublic(s);
  const text = JSON.stringify(packed);
  for (const p of s.players) assert.ok(p.hand.length === 0 || !text.includes(JSON.stringify(p.hand)) || p.hand.length < 2);
  assert.equal(JSON.stringify(packed).includes('"seed"'), false);
  const pub = unpackPublic(JSON.parse(text), s.players);
  const seat = 2;
  const mine = guestView(pub, seat, s.players[seat].hand, [...s.log]);
  const real = viewFor(s, seat);
  for (const k of ['trump', 'trickNumber', 'trick', 'lastTrick', 'resolution', 'pending', 'phase', 'trash', 'result', 'actionCount', 'marketExhausted', 'marketDeckEmpty']) {
    assert.deepEqual(mine[k], real[k], k);
  }
  assert.deepEqual(mine.market.faceUp, real.market.faceUp);
  assert.equal(mine.market.deckCount, real.market.deckCount);
  mine.players.forEach((p, i) => {
    const r = real.players[i];
    for (const k of ['name', 'kind', 'level', 'handCount', 'discard', 'score', 'streak', 'bestStreak', 'stats']) assert.deepEqual(p[k], r[k], `${k} of ${i}`);
    assert.deepEqual(p.hand, r.hand);
  });
  assert.deepEqual(mine.log, s.log);
  assert.equal(viewFor(s, 0).seed, null);
});

test('ledger lines travel as a tail and are stitched by number', () => {
  const log = Array.from({ length: 50 }, (_, i) => ({ type: 'play', trick: i, player: 1, card: i }));
  const tail = logTail(log, 300);
  assert.ok(tail.from > 0 && tail.from < 50);
  assert.ok(byteSize(tail.lines) <= 300);
  const known = [];
  mergeLog(known, 0, log.slice(0, 10));
  mergeLog(known, tail.from, tail.lines);
  const seen = known.filter((x) => x !== undefined);
  assert.deepEqual(seen.slice(0, 10), log.slice(0, 10));
  assert.deepEqual(seen.slice(10), tail.lines);
  assert.equal(known.length, 50);
});

test('a message always fits the platform limit, however long the game', () => {
  let s = createGame({ seed: 4, players: players().map((p) => ({ ...p, name: 'Ääääääääääääääääääää' })) });
  while (s.phase !== 'over') {
    s = applyAction(s, legalActions(s).at(-1));
    const msg = { tm: 1, role: 'host', game: { v: packPublic(s), h: { 1: { i: 'x'.repeat(16), c: 'y'.repeat(200) }, 2: { i: 'x'.repeat(16), c: 'y'.repeat(200) }, 3: { i: 'x'.repeat(16), c: 'y'.repeat(200) } } } };
    const fitted = fitMessage(msg, s.log);
    assert.ok(fitted);
    assert.ok(byteSize(fitted) <= PRESENCE_LIMIT);
  }
});

test('a sealed hand opens only for its own seat, game and move', async () => {
  const host = await makeKeys();
  const guest = await makeKeys();
  const other = await makeKeys();
  const hk = await sharedKey(host.privateKey, guest.publicText);
  const gk = await sharedKey(guest.privateKey, host.publicText);
  const ok = await sharedKey(other.privateKey, host.publicText);
  const box = await seal(hk, [3, 17, 40], handLabel('g1', 2, 9));
  assert.deepEqual(await unseal(gk, box, handLabel('g1', 2, 9)), [3, 17, 40]);
  await assert.rejects(unseal(ok, box, handLabel('g1', 2, 9)));
  await assert.rejects(unseal(gk, box, handLabel('g1', 2, 10)));
  await assert.rejects(unseal(gk, box, handLabel('g1', 1, 9)));
});

test('moves and names from other devices are cleaned', () => {
  assert.deepEqual(cleanAction({ type: 'play', card: 5, player: 3, extra: 'x' }), { type: 'play', card: 5 });
  assert.equal(cleanAction({ type: 'play', card: 104 }), null);
  assert.equal(cleanAction({ type: 'play', card: '5' }), null);
  assert.deepEqual(cleanAction({ type: 'recall', card: null }), { type: 'recall', card: null });
  assert.equal(cleanAction({ type: 'chooseTrump', suit: 4 }), null);
  assert.equal(cleanAction({ type: 'eval' }), null);
  assert.equal(cleanName('  Ann\u202eette\u0000  ', 'F'), 'Annette');
  assert.equal(cleanName('x'.repeat(40), 'F').length, 20);
  assert.equal(cleanName(42, 'Friend'), 'Friend');
});

test('a remote seat waits for its player, and a computer stands in while they are away', async () => {
  const setup = { seed: 3, rules: {}, players: players(['human', 'remote', 'bot', 'bot']) };
  const ctl = new GameController({ setup, settings: { speed: 'fast', pauseAfterDay: false, openHands: false }, onChange() {}, onError: (e) => assert.fail(e), pace: { botDelay: 0, dayPause: 0 } });
  ctl.start();
  // Seat 0 is the person here; play for them, and wait at seat 1.
  await until(() => ctl.state.pending.player === 0 || ctl.state.pending.player === 1);
  ctl.setAway(1, true);
  let moves = 0;
  while (!ctl.isOver && moves < 400) {
    await until(() => ctl.isOver || ctl.state.pending?.player === 0);
    if (ctl.isOver) break;
    assert.equal(ctl.actFor(1, { type: 'play', card: 0 }) !== null, true); // not seat 1's turn
    const a = legalActions(ctl.state)[0];
    assert.equal(ctl.act(a), null);
    moves++;
  }
  assert.ok(ctl.isOver);
  ctl.stop();
});

test('two devices play a whole game together, with computers in the other seats', async () => {
  const hub = new FakeHub();
  const hostLobby = hub.device('user-host');
  const guestLobby = hub.device('user-guest');
  let host;
  host = await HostTable.open({ name: 'Mark', botNames: ['Pieter', 'Griet', 'Hendrick'], levels: ['normal', 'easy', 'normal'], onChange: () => {}, lobby: hostLobby });
  const guest = await GuestTable.join({ code: normalizeCode(host.code.toLowerCase()), name: 'Anna', onChange: () => {}, lobby: guestLobby });
  await until(() => guest.status === 'lobby');
  assert.equal(host.seats[1].kind, 'remote');
  assert.equal(host.seats[1].name, 'Anna');
  assert.equal(guest.you, 1);
  assert.equal(guest.hostName, 'Mark');

  const setup = host.setup(77, {});
  assert.deepEqual(setup.players.map((p) => p.kind), ['human', 'remote', 'bot', 'bot']);
  const ctl = new GameController({ setup, settings: { speed: 'fast', pauseAfterDay: false, openHands: false }, onChange: () => host.publish(), onError: (e) => assert.fail(e), pace: { botDelay: 0, dayPause: 0 } });
  ctl.online = 'host';
  host.attach(ctl);
  ctl.start();

  let guestMoves = 0;
  let checks = 0;
  while (!ctl.isOver) {
    await until(() => ctl.isOver || ctl.state.pending?.player === 0 || (guest.view && guest.moves === ctl.history.length && ctl.state.pending?.player === 1));
    if (ctl.isOver) break;
    if (ctl.state.pending.player === 0) {
      ctl.act(legalActions(ctl.state)[0]);
      continue;
    }
    // The friend's screen shows exactly what the rules let them see.
    const real = viewFor(ctl.state, 1);
    assert.deepEqual(guest.view.players[1].hand, real.players[1].hand);
    assert.deepEqual(guest.view.pending, real.pending);
    assert.equal(guest.view.players[0].hand, null);
    checks++;
    const before = ctl.history.length;
    const choices = legalActions(guest.view);
    assert.equal(guest.act(choices[choices.length - 1]), null);
    await until(() => ctl.history.length > before);
    guestMoves++;
  }
  await until(() => guest.isOver);
  assert.ok(guestMoves > 10, `the friend moved ${guestMoves} times`);
  assert.ok(checks > 10);
  assert.deepEqual(guest.view.result, ctl.state.result);
  // The ledger reached the friend in full.
  assert.deepEqual(guest.view.log, ctl.state.log);
  assert.ok(hub.maxPresence <= PRESENCE_LIMIT);
  ctl.stop();
  await guest.close();
  await host.close();
});

test('a friend who leaves is covered by a computer, and gets their seat back on rejoining', async () => {
  const hub = new FakeHub();
  const host = await HostTable.open({ name: 'Mark', botNames: ['Pieter', 'Griet', 'Hendrick'], levels: ['normal', 'normal', 'normal'], onChange: () => {}, lobby: hub.device('u1'), awayAfterMs: 30 });
  const guest = await GuestTable.join({ code: host.code, name: 'Anna', onChange: () => {}, lobby: hub.device('u2') });
  await until(() => guest.status === 'lobby');
  const ctl = new GameController({ setup: host.setup(5, {}), settings: { speed: 'fast', pauseAfterDay: false, openHands: false }, onChange: () => host.publish(), onError: (e) => assert.fail(e), pace: { botDelay: 0, dayPause: 0 } });
  host.attach(ctl);
  ctl.start();
  await until(() => guest.status === 'game');
  await guest.close();
  await until(() => ctl.away.has(1));
  // With the friend away, the game goes on without them: the computer plays seat 1.
  const start = ctl.history.length;
  while (ctl.history.length < start + 8 && !ctl.isOver) {
    await until(() => ctl.isOver || ctl.state.pending?.player === 0 || ctl.history.length >= start + 8);
    if (ctl.state.pending?.player === 0) ctl.act(legalActions(ctl.state)[0]);
  }
  // The same person comes back on a new tab: same user id, new peer.
  const again = await GuestTable.join({ code: host.code, name: 'Anna', onChange: () => {}, lobby: hub.device('u2') });
  await until(() => !ctl.away.has(1) && again.status === 'game');
  assert.equal(again.you, 1);
  // A stranger cannot take the seat.
  const stranger = await GuestTable.join({ code: host.code, name: 'Eve', onChange: () => {}, lobby: hub.device('u3') });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(stranger.you, null);
  assert.equal(stranger.view, null);
  ctl.stop();
  await Promise.all([again.close(), stranger.close(), host.close()]);
});
