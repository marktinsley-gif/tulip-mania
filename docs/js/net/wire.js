// What travels between devices in an online game. Pure functions, so they
// can be tested without a browser.
//
// The host's device runs the real game. Every other device gets:
//   - the public view: the state with every hand hidden and no seed or rng
//     (the same thing any player could see by watching the table),
//   - its own hand, sealed so that only that device can read it (see seal.js),
//   - the newest lines of the ledger, as many as fit.
// The platform carries at most 4 KiB per message, so the ledger travels as a
// rolling tail and each guest stitches the lines together by their numbers.

import { viewFor } from '../engine/game.js';

export const PROTOCOL = 1;
/** The platform's limit on one participant's shared state, in UTF-8 bytes. */
export const PRESENCE_LIMIT = 4096;
/** Room names: the platform allows ^[a-z0-9][a-z0-9_.-]{0,47}$ */
export const ROOM_PREFIX = 'tulip-';
/** Table codes: letters and digits that cannot be mistaken for each other. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;

const encoder = new TextEncoder();
export const byteSize = (value) => encoder.encode(JSON.stringify(value)).length;

/** A fresh table code, from a source of random 32-bit integers. */
export function makeCode(randomInt = () => crypto.getRandomValues(new Uint32Array(1))[0]) {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt() % CODE_ALPHABET.length];
  return code;
}

/** Clean up what someone typed as a code. Returns null when it cannot be a code. */
export function normalizeCode(text) {
  const code = String(text ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (code.length !== CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

export const roomName = (code) => ROOM_PREFIX + code.toLowerCase();

/** The state with every hand hidden, and without the ledger. */
export function publicView(state) {
  const v = viewFor(state, -1);
  v.viewer = null;
  v.log = null;
  return v;
}

const STAT_KEYS = ['first', 'second', 'third', 'fourth', 'bought', 'rotted', 'rescues', 'reshuffles'];

/**
 * The public view, packed small. Names travel once with the seats, and what
 * only the computer players use (what is known about who holds which card)
 * stays on the host's device.
 */
export function packPublic(state) {
  const v = publicView(state);
  return {
    rules: v.rules,
    players: v.players.map((p) => [p.handCount, p.discard, p.score, p.streak, p.bestStreak, STAT_KEYS.map((k) => p.stats[k])]),
    market: [v.market.faceUp, v.market.deckCount],
    trash: v.trash,
    trump: v.trump,
    trickNumber: v.trickNumber,
    trick: v.trick,
    lastTrick: v.lastTrick,
    resolution: v.resolution,
    pending: v.pending,
    phase: v.phase,
    flags: [v.marketExhausted, v.marketDeckEmpty],
    result: v.result,
    actionCount: v.actionCount,
  };
}

/**
 * Rebuild a public view from `packPublic`'s output and the seats' names.
 * @param {any} p packed view
 * @param {{ name: string, kind: string, level: string | null }[]} seats
 */
export function unpackPublic(p, seats) {
  return {
    version: 1,
    rules: p.rules,
    seed: null,
    rng: null,
    viewer: null,
    players: p.players.map(([handCount, discard, score, streak, bestStreak, stats], i) => ({
      name: String(seats[i]?.name ?? `Player ${i + 1}`),
      kind: seats[i]?.kind ?? 'human',
      level: seats[i]?.level ?? null,
      hand: null,
      handCount,
      discard,
      score,
      streak,
      bestStreak,
      stats: Object.fromEntries(STAT_KEYS.map((k, j) => [k, stats[j] ?? 0])),
    })),
    market: { faceUp: p.market[0], deck: null, deckCount: p.market[1] },
    startingPool: [],
    trash: p.trash,
    trump: p.trump,
    trickNumber: p.trickNumber,
    trick: p.trick,
    lastTrick: p.lastTrick,
    resolution: p.resolution,
    pending: p.pending,
    phase: p.phase,
    marketExhausted: p.flags[0],
    marketDeckEmpty: p.flags[1],
    knowledge: { owner: new Array(52 * (p.rules?.decks ?? 1)).fill(-1), voids: p.players.map(() => [false, false, false, false]) },
    result: p.result,
    log: [],
    actionCount: p.actionCount,
  };
}

/**
 * The newest ledger lines that fit in `budget` bytes.
 * @returns {{ from: number, lines: any[] }} `from` is the number of the first line sent.
 */
export function logTail(log, budget) {
  let used = 2;
  let from = log.length;
  while (from > 0) {
    const size = byteSize(log[from - 1]) + 1;
    if (used + size > budget) break;
    used += size;
    from--;
  }
  return { from, lines: log.slice(from) };
}

/**
 * Add received ledger lines to the ones already known. Lines are kept by
 * number, so a line missed while away stays missing rather than shifting the rest.
 * @param {any[]} known a sparse array indexed by line number (changed in place)
 */
export function mergeLog(known, from, lines) {
  if (!Array.isArray(lines) || !Number.isInteger(from) || from < 0) return known;
  lines.forEach((line, i) => {
    known[from + i] = line;
  });
  return known;
}

/** The view one player gets: the public view plus their own hand and the known ledger. */
export function guestView(pub, seat, hand, knownLog) {
  const v = structuredClone(pub);
  v.viewer = seat;
  if (seat !== null && v.players[seat]) {
    v.players[seat].hand = Array.isArray(hand) ? hand.slice() : [];
  }
  v.log = knownLog.filter((line) => line !== undefined);
  return v;
}

/**
 * Fit the host's message within the platform's limit: everything but the
 * ledger first, then as many ledger lines as the rest of the space allows.
 * @param {Record<string, any>} message without its `game.log`
 * @param {any[]} log
 * @returns {Record<string, any> | null} null when even an empty ledger does not fit
 */
export function fitMessage(message, log, limit = PRESENCE_LIMIT - 96) {
  const base = structuredClone(message);
  if (base.game) base.game.log = { from: log.length, lines: [] };
  const baseSize = byteSize(base);
  if (baseSize > limit) return null;
  if (base.game) base.game.log = logTail(log, limit - baseSize);
  return base;
}
