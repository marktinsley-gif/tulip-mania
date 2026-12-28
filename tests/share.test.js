import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, createGame, legalActions } from '../js/engine/game.js';
import { GuestTable, HostTable, OnlineError } from '../js/net/table.js';
import { GameController } from '../js/ui/controller.js';
import { openLobby, reopen } from '../js/ui/hosting.js';
import { device } from '../js/ui/install.js';
import { scoreLines, scoreText } from '../js/ui/scorecard.js';
import { invitedTo, inviteLink, inviteText } from '../js/ui/share.js';
import { FakeHub } from './fake-room.js';

const until = async (check, ms = 10000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};
const hostOptions = (hub, extra = {}) => ({ name: 'Mark', botNames: ['Pieter', 'Griet', 'Hendrick'], levels: ['normal', 'normal', 'normal'], onChange: () => {}, lobby: hub.device(), ...extra });

test('an invitation link carries the table code and nothing else', () => {
  const link = inviteLink('K7QX2', 'https://example.org/tulip-mania/?table=OLD&x=1#y');
  assert.equal(link, 'https://example.org/tulip-mania/?table=K7QX2');
  assert.equal(invitedTo(link), 'K7QX2');
  assert.equal(invitedTo('https://example.org/?table=k7qx2'), 'K7QX2');
  assert.equal(invitedTo('https://example.org/?table=<b>'), null);
  assert.equal(invitedTo('https://example.org/'), null);
  assert.ok(inviteText('K7QX2', link).includes(link));
});

test('shared scores name the winner and give equal scores the same place', () => {
  const state = {
    players: [{ name: 'Mark', score: 25 }, { name: 'Anna', score: 9 }, { name: 'Griet', score: 9 }, { name: 'Jan', score: 1 }],
    result: { winners: [0], ranking: [0, 1, 2, 3], tricks: 33 },
  };
  assert.deepEqual(scoreLines(state).rows.map((r) => r.place), [1, 2, 2, 4]);
  assert.equal(scoreText(state, 'https://x/'), 'Tulip Mania: Mark won with 25 points, after 33 days of trading.\n\n1. Mark: 25\n2. Anna: 9\n2. Griet: 9\n4. Jan: 1\n\nPlay it here: https://x/');
  state.players[1].score = 25;
  state.result.winners = [0, 1];
  assert.match(scoreText(state, ''), /Mark and Anna shared the win with 25 points/);
});

test('shared scores work on a real finished game', () => {
  let s = createGame({ seed: 9, players: ['A', 'B', 'C', 'D'].map((name) => ({ name, kind: 'bot', level: 'normal' })) });
  while (s.phase !== 'over') s = applyAction(s, legalActions(s)[0]);
  const { rows } = scoreLines(s);
  assert.equal(rows.length, 4);
  assert.ok(rows[0].win);
  assert.ok(rows.every((r, i) => i === 0 || r.score <= rows[i - 1].score));
});

test('install steps suit the device', () => {
  assert.equal(device({ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 5 }), 'iphone');
  assert.equal(device({ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 0 }), 'mac');
  assert.equal(device({ userAgent: 'Mozilla/5.0 (Linux; Android 15)', maxTouchPoints: 5 }), 'android');
  assert.equal(device({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)', maxTouchPoints: 0 }), 'computer');
});

test('a waiting table is offered for a day', () => {
  const now = Date.now();
  assert.ok(openLobby({ code: 'K7QX2', savedAt: now - 3600e3 }, now));
  assert.equal(openLobby({ code: 'K7QX2', savedAt: now - 25 * 3600e3 }, now), null);
  assert.equal(openLobby(null, now), null);
});

test('reopening keeps trying while the old code is still held, and can be given up', async () => {
  const hub = new FakeHub();
  const real = hub.device();
  let tries = 0;
  const lobby = {
    join(...args) {
      if (++tries < 3) throw Object.assign(new Error('taken'), { code: 'limit_reached' });
      return real.join(...args);
    },
  };
  const table = await reopen(hostOptions(hub, { code: 'K7QX2', lobby }), () => false, { tryAgainMs: 5 });
  assert.equal(tries, 3);
  assert.equal(table.code, 'K7QX2');
  await table.close();
  const taken = { join: () => Promise.reject(Object.assign(new Error('taken'), { code: 'limit_reached' })) };
  let n = 0;
  assert.equal(await reopen(hostOptions(hub, { lobby: taken }), () => ++n > 3, { tryAgainMs: 1 }), null);
  await assert.rejects(reopen(hostOptions(hub, { lobby: taken }), () => false, { tryAgainMs: 1, giveUpMs: 20 }), (e) => e instanceof OnlineError && e.code === 'in_use');
});

test('a friend who reloads takes their seat over at once, in the waiting room and in a game', async () => {
  const hub = new FakeHub();
  const host = await HostTable.open(hostOptions(hub));
  const join = async (tok) => {
    const real = GuestTable.token;
    GuestTable.token = () => tok;
    try {
      return await GuestTable.join({ code: host.code, name: 'Anna', onChange: () => {}, lobby: hub.device() });
    } finally {
      GuestTable.token = real;
    }
  };
  const first = await join('anna-token');
  await until(() => first.status === 'lobby');
  // The first connection isn't known to be gone yet when the second arrives.
  const second = await join('anna-token');
  await until(() => second.status === 'lobby');
  assert.equal(second.you, 1);
  assert.equal(host.seats.filter((s) => s.kind === 'remote').length, 1);
  assert.equal(host.waitingGuests, 0);

  const ctl = new GameController({ setup: host.setup(5, {}), settings: { speed: 'fast', pauseAfterDay: false, openHands: false }, onChange: () => host.publish(), onError: (e) => assert.fail(e), pace: { botDelay: 0, dayPause: 0 } });
  host.attach(ctl);
  await until(() => second.status === 'game');
  const third = await join('anna-token');
  await until(() => third.status === 'game');
  assert.equal(third.you, 1);
  assert.deepEqual(third.view.players[1].hand, ctl.state.players[1].hand);
  // Another device can't, and the old connection doesn't take it back.
  const eve = await join('eve-token');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(eve.you, null);
  assert.equal(host.seats[1].tok, 'anna-token');
  assert.equal(third.you, 1);
  ctl.stop();
  await Promise.all([first.close(), second.close(), third.close(), eve.close(), host.close()]);
});
