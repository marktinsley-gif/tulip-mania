// Playing on several devices at one table.
//
// One device hosts: it runs the real game, its computer players and every
// rule check, exactly as in a game on one device. Friends join from their own
// devices with the table's code. The devices meet in a named room of the
// platform's `room` capability and talk only through each one's shared state
// ("presence"), which any signed-in person the platform lets into the
// artifact may set:
//   - the host shares the seats and, during a game, the public view of the
//     table, each friend's hand sealed for that friend alone, and the newest
//     ledger lines (see wire.js and seal.js);
//   - a friend shares their name, their public key and their latest move.
// Nothing a friend sends is trusted: the host checks every move with the
// rules engine and only takes moves for that friend's own seat.

import { IllegalActionError } from '../engine/game.js';
import { isCard } from '../engine/cards.js';
import { guestView, makeCode, mergeLog, packPublic, PROTOCOL, roomName, unpackPublic, fitMessage } from './wire.js';
import { TRUMP_FLASH_MS } from '../ui/controller.js';
import { DIRECT } from '../ui/edition.js';
import { loadPeer, peerLobby, peerSupported } from './peer.js';
import { handLabel, makeKeys, seal, sharedKey, unseal } from './seal.js';

export class OnlineError extends Error {
  /** @param {'unavailable' | 'join' | 'in_use' | 'size'} code */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// ------------------------------------------------------------------ the platform's room

/** @type {Promise<any> | null} */
let roomPromise = null;

/**
 * The platform's room, or null where this view cannot connect (not signed
 * in, opened by a public link, or not running on the platform at all).
 */
export function getRoom() {
  if (!roomPromise) {
    roomPromise = (async () => {
      if (DIRECT) {
        // The website edition connects browsers directly (see peer.js).
        if (!peerSupported()) return null;
        const Peer = await loadPeer();
        return Peer ? peerLobby(Peer) : null;
      }
      const claude = /** @type {any} */ (globalThis).claude;
      if (typeof claude?.use !== 'function') return null;
      try {
        return (await claude.use('room')) ?? null;
      } catch {
        return null;
      }
    })();
  }
  return roomPromise;
}

async function joinRoom(code, given, role) {
  const lobby = given ?? (await getRoom());
  if (!lobby) throw new OnlineError('unavailable', 'Online play is not available here.');
  try {
    return await lobby.join(roomName(code), role);
  } catch (e) {
    if (e?.code === 'limit_reached') throw new OnlineError('in_use', 'That table code is already in use. Try hosting again for a new code.');
    if (e?.code === 'not_permitted' || e?.code === 'not_granted' || e?.code === 'revoked') throw new OnlineError('unavailable', 'Online play is not available here.');
    throw new OnlineError('join', 'Could not reach the table. Check your connection and try again.');
  }
}

/** A name typed on another device: plain text, short, without control characters. */
export function cleanName(value, fallback) {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').trim().slice(0, 20) : '';
  return text || fallback;
}

/** A move from another device, reduced to the fields the engine reads. Null when it is not a move. */
export function cleanAction(a) {
  if (!a || typeof a !== 'object') return null;
  const card = (v) => Number.isInteger(v) && isCard(v);
  switch (a.type) {
    case 'play':
      return card(a.card) ? { type: 'play', card: a.card } : null;
    case 'buy':
      return card(a.card) ? { type: 'buy', card: a.card } : null;
    case 'recall':
      return a.card === null || card(a.card) ? { type: 'recall', card: a.card } : null;
    case 'chooseTrump':
      return Number.isInteger(a.suit) && a.suit >= 0 && a.suit < 4 ? { type: 'chooseTrump', suit: a.suit } : null;
    case 'rot':
      return typeof a.rot === 'boolean' ? { type: 'rot', rot: a.rot } : null;
    default:
      return null;
  }
}

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');

/** The word a friend's device proves itself with after a reload. */
const tokenOf = (g) => (typeof g.presence?.tok === 'string' && g.presence.tok ? g.presence.tok.slice(0, 40) : null);

/** How long a friend may be gone before a computer plays for them. */
export const AWAY_AFTER_MS = 12000;
/** When a table is reopened, its friends' devices need longer to notice and come back. */
const REOPEN_FACTOR = 2.5;

// ------------------------------------------------------------------ host

/**
 * @typedef {{ kind: 'human' | 'bot' | 'remote', name: string, level: string | null,
 *   peer?: string | null, by?: string | null, tok?: string | null, pk?: string | null }} Seat
 */

export class HostTable {
  /**
   * @param {{ code?: string, name: string, botNames: string[], levels: string[], seats?: Seat[], onChange: () => void, lobby?: any, awayAfterMs?: number }} options
   *   `seats` reopens a table from a saved game. `lobby` stands in for the platform's room (for tests).
   */
  static async open({ code = makeCode(), name, botNames, levels, seats, onChange, lobby, awayAfterMs = AWAY_AFTER_MS }) {
    const room = await joinRoom(code, lobby, 'host');
    const keys = await makeKeys();
    const t = new HostTable(room, keys, code, onChange);
    t.awayAfterMs = awayAfterMs;
    t.name = name;
    t.seats = seats
      ? seats.map((s) => ({ ...s, peer: null, pk: null }))
      : [{ kind: 'human', name, level: null }, ...[0, 1, 2].map((i) => ({ kind: /** @type {const} */ ('bot'), name: botNames[i], level: levels[i] ?? 'normal' }))];
    t.botNames = botNames;
    t.started = Boolean(seats);
    t.listen();
    t.publish();
    return t;
  }

  constructor(room, keys, code, onChange) {
    this.room = room;
    this.keys = keys;
    this.code = code;
    this.onChange = onChange;
    /** @type {Seat[]} */
    this.seats = [];
    this.botNames = [];
    this.name = '';
    this.started = false;
    /** @type {import('../ui/controller.js').GameController | null} */
    this.ctl = null;
    this.gameId = null;
    this.keyCache = new Map(); // public key text -> shared key promise
    this.sealCache = new Map(); // seat -> { label, pk, hand, box }
    this.awayTimers = new Map();
    /** Connections whose person has since come back on a newer one. */
    this.replaced = new Set();
    this.closed = false;
    this.busy = false;
    this.dirty = false;
    this.unsubscribe = [];
    this.lastError = '';
    /** @type {{ seat: number, n: number } | null} the last move refused, so its sender can be told */
    this.rejected = null;
    this.awayAfterMs = AWAY_AFTER_MS;
  }

  /** People on other devices in this room who want to play. */
  guests() {
    return this.room.peers().filter((p) => !p.isMe && !this.replaced.has(p.peer) && p.kind === 'viewer' && p.presence?.tm === PROTOCOL && p.presence.role === 'guest' && p.presence.code === this.code);
  }

  /** The people at this table, for the waiting room. */
  get waitingGuests() {
    const seated = new Set(this.seats.map((s) => s.peer).filter(Boolean));
    return this.guests().filter((g) => !seated.has(g.peer)).length;
  }

  listen() {
    this.unsubscribe.push(
      this.room.onPeers(
        () => this.reconcile(),
        (e) => this.fail(e),
      ),
    );
    this.unsubscribe.push(this.room.onConnection(() => this.onChange()));
  }

  fail(e) {
    this.lastError = e?.message ?? 'The connection to the table was lost.';
    this.onChange();
  }

  /** Bring the seats in line with who is in the room, and take any new moves. */
  reconcile() {
    if (this.closed) return;
    const guests = this.guests();
    const byPeer = new Map(guests.map((g) => [g.peer, g]));
    let changed = false;

    // A friend who reloads arrives on a new connection, often before the old
    // one is known to be gone: the same device's token moves their seat over.
    for (const g of guests) {
      const tok = tokenOf(g);
      if (!tok || this.seats.some((s) => s.peer === g.peer)) continue;
      const seat = this.seats.find((s) => s.kind === 'remote' && s.peer && s.tok === tok && (s.by ?? null) === (g.by ?? null));
      if (!seat) continue;
      this.replaced.add(seat.peer);
      byPeer.delete(seat.peer);
      seat.peer = g.peer;
      seat.pk = null;
      changed = true;
    }

    this.seats.forEach((seat, i) => {
      if (seat.kind !== 'remote') return;
      const here = seat.peer ? byPeer.get(seat.peer) : null;
      if (here) {
        const name = cleanName(here.presence.name, seat.name);
        if (!this.started && name !== seat.name) {
          seat.name = name;
          changed = true;
        }
        if (here.presence.pk !== seat.pk) {
          seat.pk = typeof here.presence.pk === 'string' ? here.presence.pk : null;
          changed = true;
        }
        this.clearAway(i);
        return;
      }
      if (!this.started) {
        // Left the waiting room: a computer takes the seat again.
        this.seats[i] = { kind: 'bot', name: this.botNames[i - 1] ?? `Player ${i + 1}`, level: seat.level ?? 'normal' };
        changed = true;
      } else if (seat.peer) {
        seat.peer = null;
        changed = true;
        this.startAway(i);
      }
    });

    const seated = new Set(this.seats.map((s) => s.peer).filter(Boolean));
    for (const g of guests) {
      if (seated.has(g.peer) || this.replaced.has(g.peer)) continue;
      const i = this.started ? this.returningSeat(g) : this.seats.findIndex((s, j) => j > 0 && s.kind === 'bot');
      if (i < 0) continue;
      const old = this.seats[i];
      this.seats[i] = {
        kind: 'remote',
        name: this.started ? old.name : cleanName(g.presence.name, 'Friend'),
        level: old.level ?? 'normal',
        peer: g.peer,
        by: g.by ?? null,
        tok: tokenOf(g),
        pk: typeof g.presence.pk === 'string' ? g.presence.pk : null,
      };
      seated.add(g.peer);
      this.clearAway(i);
      changed = true;
    }

    this.takeMoves(byPeer);
    // Only a change of seats needs sharing from here: a move taken shares
    // itself through the game's own change. (This runs on every change in the
    // room, this device's own sharing included, so sharing always would loop.)
    if (changed) {
      this.onChange();
      this.publish();
    }
  }

  /** In a running game, the remote seat a returning friend had. */
  returningSeat(g) {
    const tok = tokenOf(g);
    return this.seats.findIndex((s) => s.kind === 'remote' && !s.peer && ((g.by && s.by && g.by === s.by) || (!s.by && tok && s.tok === tok)));
  }

  startAway(seat, after = this.awayAfterMs) {
    if (this.awayTimers.has(seat)) return;
    this.awayTimers.set(
      seat,
      setTimeout(() => {
        this.awayTimers.delete(seat);
        if (!this.seats[seat].peer) this.ctl?.setAway(seat, true);
      }, after),
    );
  }

  clearAway(seat) {
    clearTimeout(this.awayTimers.get(seat));
    this.awayTimers.delete(seat);
    this.ctl?.setAway(seat, false);
  }

  takeMoves(byPeer) {
    const ctl = this.ctl;
    if (!ctl || ctl.isOver || !this.gameId) return;
    const p = ctl.state.pending;
    if (!p) return;
    const seat = this.seats[p.player];
    if (seat?.kind !== 'remote' || !seat.peer) return;
    const move = byPeer.get(seat.peer)?.presence?.act;
    if (!move || move.g !== this.gameId || move.n !== ctl.history.length) return;
    const action = cleanAction(move.a);
    if (!action) return;
    try {
      const error = ctl.actFor(p.player, action);
      if (error) this.rejected = { seat: p.player, n: move.n };
    } catch (e) {
      if (!(e instanceof IllegalActionError)) throw e;
    }
  }

  /** Seat settings for the waiting room. */
  setLevel(seat, level) {
    if (this.started || !this.seats[seat] || this.seats[seat].kind === 'human') return;
    this.seats[seat].level = level;
    this.publish();
  }

  /** The game setup for these seats. */
  setup(seed, rules) {
    return { seed, rules, players: this.seats.map((s) => ({ name: s.name, kind: s.kind, level: s.kind === 'human' ? null : s.level })) };
  }

  /** Start showing a game (a new one or one resumed from a save). */
  attach(ctl, gameId = randomId()) {
    this.ctl = ctl;
    this.gameId = gameId;
    this.started = true;
    this.sealCache.clear();
    this.rejected = null;
    // Friends who are not here yet start as away; a computer plays for them until they come.
    this.seats.forEach((s, i) => {
      if (s.kind === 'remote' && !s.peer) this.startAway(i, this.awayAfterMs * REOPEN_FACTOR);
    });
    this.publish();
  }

  /** What to keep in the save so the table can be reopened. */
  saveData() {
    return { code: this.code, gameId: this.gameId, seats: this.seats.map(({ kind, name, level, by, tok }) => ({ kind, name, level, by: by ?? null, tok: tok ?? null })) };
  }

  connected() {
    return this.room.connected();
  }

  /** Share the table's current state. Calls made while one is running are folded into one more. */
  publish() {
    if (this.closed) return;
    if (this.busy) {
      this.dirty = true;
      return;
    }
    this.busy = true;
    this.buildMessage()
      .then((msg) => {
        if (!msg || this.closed) return;
        return this.room.presence(msg);
      })
      .catch((e) => {
        console.warn('Tulip Mania: could not share the table', e);
      })
      .finally(() => {
        this.busy = false;
        if (this.dirty) {
          this.dirty = false;
          this.publish();
        }
      });
  }

  async buildMessage() {
    const seats = this.seats.map((s) => ({ n: s.name, k: s.kind, l: s.level, p: s.kind === 'human' ? null : (s.peer ?? null) }));
    /** @type {Record<string, any>} */
    const msg = { tm: PROTOCOL, role: 'host', code: this.code, name: this.name, pk: this.keys.publicText, seats, game: null };
    const ctl = this.ctl;
    if (ctl && this.gameId) {
      const n = ctl.history.length;
      const hands = {};
      for (let i = 0; i < this.seats.length; i++) {
        const s = this.seats[i];
        if (s.kind !== 'remote' || !s.peer || !s.pk) continue;
        hands[i] = await this.sealHand(i, s.pk, n);
      }
      msg.game = {
        g: this.gameId,
        n,
        v: packPublic(ctl.state),
        h: hands,
        th: ctl.thinking,
        hd: ctl.held,
        aw: [...ctl.away],
        rj: this.rejected ?? null,
      };
    }
    const fitted = fitMessage(msg, ctl && this.gameId ? ctl.state.log : []);
    if (!fitted) throw new OnlineError('size', 'The table is too large to share.');
    return fitted;
  }

  async sealHand(seat, pk, n) {
    const label = handLabel(this.gameId, seat, n);
    const hand = this.ctl.state.players[seat].hand;
    const cached = this.sealCache.get(seat);
    if (cached && cached.label === label && cached.pk === pk) return cached.box;
    if (!this.keyCache.has(pk)) this.keyCache.set(pk, sharedKey(this.keys.privateKey, pk));
    const key = await this.keyCache.get(pk);
    const box = await seal(key, hand, label);
    this.sealCache.set(seat, { label, pk, box });
    return box;
  }

  async close() {
    this.closed = true;
    this.awayTimers.forEach((t) => clearTimeout(t));
    this.unsubscribe.forEach((u) => u());
    try {
      await this.room.leave();
    } catch {
      // Leaving is best effort.
    }
  }
}

// ------------------------------------------------------------------ guest

/** The table as seen from a friend's device. It stands in for GameController on screen. */
export class GuestTable {
  /** @param {{ code: string, name: string, onChange: () => void, lobby?: any }} options */
  static async join({ code, name, onChange, lobby }) {
    const room = await joinRoom(code, lobby, 'guest');
    const keys = await makeKeys();
    const t = new GuestTable(room, keys, code, name, onChange);
    t.listen();
    await room.presence({ tm: PROTOCOL, role: 'guest', code, name, pk: keys.publicText, tok: t.tok, act: null });
    t.joinedAt = Date.now();
    t.timer = setTimeout(() => onChange(), 9000); // to say so if no table answers
    return t;
  }

  constructor(room, keys, code, name, onChange) {
    this.room = room;
    this.keys = keys;
    this.code = code;
    this.name = name;
    this.onChange = onChange;
    this.tok = GuestTable.token(code);
    this.joinedAt = Date.now();
    this.hostPeer = null;
    this.hostKey = null; // { pk, key }
    this.seats = [];
    this.hostName = '';
    this.you = null;
    this.gameId = null;
    this.knownLog = [];
    /** The latest table state from the host, decoded. */
    this.view = null;
    this.moves = 0;
    this.thinking = null;
    this.held = null;
    this.away = new Set();
    this.trumpFlashUntil = 0;
    this.followFlashUntil = 0;
    this.resultsShown = false;
    this.sent = null; // the move number of a move sent and not yet taken
    this.rejected = null;
    this.closed = false;
    this.hostGone = false;
    this.unsubscribe = [];
    this.lastError = '';
    this.decoding = Promise.resolve();
    this.settings = { speed: 'normal', pauseAfterDay: false, openHands: false };
    this.timer = null;
    /** @type {'guest'} */
    this.online = 'guest';
  }

  /** A random word that lets the host give this device its seat back after a reload. */
  static token(code) {
    const key = `tulip-mania/table/${code}`;
    try {
      const saved = localStorage.getItem(key);
      if (saved) return saved;
      const tok = randomId() + randomId();
      localStorage.setItem(key, tok);
      return tok;
    } catch {
      return randomId() + randomId();
    }
  }

  listen() {
    this.unsubscribe.push(
      this.room.onPeers(
        () => this.reconcile(),
        (e) => {
          this.lastError = e?.message ?? 'The connection to the table was lost.';
          this.onChange();
        },
      ),
    );
    this.unsubscribe.push(this.room.onConnection(() => this.onChange()));
  }

  connected() {
    return this.room.connected();
  }

  /** The host of this table: the host whose seats include this device, else the first one found. */
  findHost() {
    const me = this.room.peers().find((p) => p.isMe && p.sameTab)?.peer;
    const hosts = this.room.peers().filter((p) => !p.isMe && p.kind === 'viewer' && p.presence?.tm === PROTOCOL && p.presence.role === 'host' && p.presence.code === this.code && Array.isArray(p.presence.seats));
    return { me, host: hosts.find((h) => h.presence.seats.some((s) => s?.p === me)) ?? hosts.find((h) => h.peer === this.hostPeer) ?? hosts[0] ?? null };
  }

  /** The state of the table: 'searching', 'nohost', 'lobby', 'full', 'game' or 'gone'. */
  get status() {
    if (this.gameId && this.view) return 'game';
    if (this.hostPeer) return this.you === null ? (this.hostGone ? 'gone' : 'full') : 'lobby';
    return Date.now() - this.joinedAt > 8000 ? 'nohost' : 'searching';
  }

  reconcile() {
    if (this.closed) return;
    const { me, host } = this.findHost();
    if (!host) {
      if (this.hostPeer) {
        this.hostGone = true;
        this.onChange();
      }
      return;
    }
    this.hostPeer = host.peer;
    this.hostGone = false;
    const m = host.presence;
    this.hostName = cleanName(m.name, 'The host');
    this.seats = m.seats.slice(0, 4).map((s, i) => ({ name: cleanName(s?.n, `Player ${i + 1}`), kind: ['human', 'bot', 'remote'].includes(s?.k) ? s.k : 'bot', level: typeof s?.l === 'string' ? s.l : null, peer: s?.p ?? null }));
    const seat = this.seats.findIndex((s) => s.kind === 'remote' && s.peer === me);
    this.you = seat < 0 ? null : seat;
    const game = m.game;
    if (!game || seat < 0) {
      this.onChange();
      return;
    }
    // Decode one update at a time, in order.
    this.decoding = this.decoding.then(() => this.take(m, game, seat)).catch((e) => {
      console.warn('Tulip Mania: could not read the table', e);
    });
  }

  async take(m, game, seat) {
    if (typeof game.g !== 'string' || !Number.isInteger(game.n)) return;
    if (game.g === this.gameId && game.n < this.moves) return; // an older update arrived late
    if (game.g !== this.gameId) {
      this.gameId = game.g;
      this.knownLog = [];
      this.resultsShown = false;
      this.sent = null;
      this.view = null;
    }
    let hand = [];
    const box = game.h?.[seat];
    if (box) {
      if (this.hostKey?.pk !== m.pk) this.hostKey = { pk: m.pk, key: await sharedKey(this.keys.privateKey, m.pk) };
      hand = await unseal(this.hostKey.key, box, handLabel(game.g, seat, game.n));
    } else if (this.view) {
      return; // wait for the update that carries this device's hand
    }
    const followSeen = this.knownLog.some((e) => e?.type === 'followStart');
    if (game.log) mergeLog(this.knownLog, game.log.from, game.log.lines);
    if (this.view && !followSeen && this.knownLog.some((e) => e?.type === 'followStart')) {
      this.followFlashUntil = Date.now() + TRUMP_FLASH_MS;
      setTimeout(() => !this.closed && this.onChange(), TRUMP_FLASH_MS + 50);
    }
    const pub = unpackPublic(game.v, this.seats);
    const view = guestView(pub, seat, hand, this.knownLog);
    if (this.view && view.trump !== this.view.trump) {
      this.trumpFlashUntil = Date.now() + TRUMP_FLASH_MS;
      setTimeout(() => !this.closed && this.onChange(), TRUMP_FLASH_MS + 50);
    }
    this.view = view;
    this.moves = game.n;
    this.thinking = Number.isInteger(game.th) ? game.th : null;
    this.held = Number.isInteger(game.hd) ? game.hd : null;
    this.away = new Set(Array.isArray(game.aw) ? game.aw.filter(Number.isInteger) : []);
    if (this.sent !== null && this.sent !== game.n) this.sent = null;
    this.rejected = game.rj && game.rj.seat === seat && game.rj.n === this.sent ? 'That move was not accepted.' : null;
    this.onChange();
  }

  // ---- the same face as GameController, for the screen

  get state() {
    return this.view;
  }

  get visibleState() {
    return this.view;
  }

  get isOver() {
    return this.view?.phase === 'over';
  }

  get history() {
    return { length: this.moves };
  }

  get setup() {
    return { seed: null, rules: this.view?.rules, players: this.seats };
  }

  /** A friend cannot move the table on; the host's device does. */
  get canContinue() {
    return false;
  }

  /** Send a move. Returns an error message, or null when it was sent. */
  act(action) {
    const s = this.view;
    if (!s || this.isOver) return 'The game is over.';
    if (s.pending?.player !== this.you) return 'It is not your turn.';
    if (this.sent === this.moves) return null; // already sent; waiting for the table
    if (!this.connected()) return 'Not connected to the table right now. Try again in a moment.';
    const clean = cleanAction(action);
    if (!clean) return 'That is not a move.';
    this.sent = this.moves;
    this.room.presence({ act: { g: this.gameId, n: this.moves, a: clean } }).catch(() => {
      this.sent = null;
      this.lastError = 'The move could not be sent. Try again.';
      this.onChange();
    });
    return null;
  }

  continue() {}

  updateSettings() {}

  start() {}

  stop() {}

  save() {
    return null;
  }

  async close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.unsubscribe.forEach((u) => u());
    try {
      await this.room.leave();
    } catch {
      // Leaving is best effort.
    }
  }
}
