// Runs one game on screen: applies the person's actions, asks computer
// players for theirs, paces the table so people can follow, and records
// every action so a game can be saved, resumed or replayed exactly.

import { applyAction, createGame, IllegalActionError, viewFor } from '../engine/game.js';
import { createRng } from '../engine/rng.js';
import { chooseBotAction } from '../ai/bots.js';

export const SPEEDS = Object.freeze({
  slow: { label: 'Slow', botDelay: 1200, dayPause: 3200 },
  normal: { label: 'Normal', botDelay: 700, dayPause: 2200 },
  fast: { label: 'Fast', botDelay: 250, dayPause: 1000 },
});

export const HARD_THINK_MS = 700;
export const TRUMP_FLASH_MS = 4500;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @typedef {{ speed: keyof typeof SPEEDS, pauseAfterDay: boolean, openHands: boolean }} TableSettings
 * @typedef {{ setup: any, history: any[], settings: TableSettings, savedAt?: number }} SaveData
 */

export class GameController {
  /**
   * @param {{ setup: any, settings: TableSettings, history?: any[], onChange: () => void, onError: (e: Error) => void, pace?: { botDelay: number, dayPause: number } }} options
   *   setup = { seed, rules, players: [{ name, kind: 'human' | 'bot' | 'remote', level }] }
   *   A 'remote' seat is a person on another device (see ../net/table.js). While they
   *   are away, a computer player at their level (Normal if none) plays for them.
   */
  constructor({ setup, settings, history = [], onChange, onError, pace }) {
    this.setup = setup;
    this.settings = settings;
    this.onChange = onChange;
    this.onError = onError;
    this.history = [];
    this.state = createGame(setup);
    // Replay a saved game action by action, so it is rebuilt exactly.
    for (const action of history) {
      this.state = applyAction(this.state, action);
      this.history.push(action);
    }
    this.you = setup.players.findIndex((p) => p.kind === 'human');
    if (this.you < 0) this.you = null;
    this.thinking = null;
    this.held = null; // the number of a finished day still shown on the table
    this.error = null;
    this.botRng = createRng(`bots-${setup.seed}-${history.length}`);
    this.stopped = false;
    this.wake = null;
    this.timer = null;
    this.resultsShown = false;
    this.trumpFlashUntil = 0; // the table highlights a change of trumps until this time
    this.followFlashUntil = 0; // the table announces that following suit is now required until this time
    /** Remote seats whose person has gone; a computer plays for them meanwhile. */
    this.away = new Set();
    /** Fixed timings instead of the speed setting (for tests). */
    this.pace = pace ?? null;
  }

  get speed() {
    return this.pace ?? SPEEDS[this.settings.speed] ?? SPEEDS.normal;
  }

  get isOver() {
    return this.state.phase === 'over';
  }

  /** The state as the person at the screen may see it. */
  get visibleState() {
    if (this.settings.openHands) return this.state;
    return viewFor(this.state, this.you);
  }

  start() {
    this.loop().catch((e) => {
      this.error = e;
      this.onError(e);
    });
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.release();
  }

  /** Save data: the setup plus every action taken. */
  save() {
    return { setup: this.setup, history: this.history, settings: this.settings, savedAt: Date.now() };
  }

  /** The person's action. Returns an error message, or null when it was accepted. */
  act(action) {
    if (this.stopped || this.isOver) return 'The game is over.';
    const p = this.state.pending;
    if (!p || p.player !== this.you) return 'It is not your turn.';
    if (this.held !== null) this.held = null; // playing on clears the finished day
    try {
      this.apply(action);
    } catch (e) {
      if (e instanceof IllegalActionError) return e.message;
      throw e;
    }
    this.release();
    return null;
  }

  /**
   * An action from the person at a remote seat. Returns an error message, or
   * null when it was accepted.
   */
  actFor(seat, action) {
    if (this.stopped || this.isOver) return 'The game is over.';
    if (this.setup.players[seat]?.kind !== 'remote') return 'That seat is not played from another device.';
    const p = this.state.pending;
    if (!p || p.player !== seat) return 'It is not their turn.';
    if (this.held !== null) this.held = null;
    try {
      this.apply({ ...action, player: seat });
    } catch (e) {
      if (e instanceof IllegalActionError) return e.message;
      throw e;
    }
    this.release();
    return null;
  }

  /** Mark a remote seat's person as gone (a computer plays for them) or back. */
  setAway(seat, away) {
    if (this.away.has(seat) === away) return;
    if (away) this.away.add(seat);
    else this.away.delete(seat);
    this.onChange();
    this.release();
  }

  /** Whether a computer chooses for this seat right now. */
  botPlays(seat) {
    const kind = this.setup.players[seat].kind;
    return kind === 'bot' || (kind === 'remote' && this.away.has(seat));
  }

  /** Move on from a finished day. */
  continue() {
    if (this.held === null) return;
    this.held = null;
    clearTimeout(this.timer);
    this.onChange();
    this.release();
  }

  updateSettings(settings) {
    this.settings = { ...this.settings, ...settings };
    if (!this.settings.pauseAfterDay && this.held !== null) this.scheduleContinue();
    this.onChange();
  }

  apply(action) {
    const before = this.state.trickNumber;
    const trumpBefore = this.state.trump;
    const logBefore = this.state.log.length;
    this.state = applyAction(this.state, action);
    if (this.state.log.slice(logBefore).some((e) => e.type === 'followStart')) {
      this.followFlashUntil = Date.now() + TRUMP_FLASH_MS;
      setTimeout(() => !this.stopped && this.onChange(), TRUMP_FLASH_MS + 50);
    }
    if (this.state.trump !== trumpBefore) {
      this.trumpFlashUntil = Date.now() + TRUMP_FLASH_MS;
      setTimeout(() => !this.stopped && this.onChange(), TRUMP_FLASH_MS + 50);
    }
    this.history.push(action);
    if (this.state.trickNumber !== before || this.isOver) {
      this.held = this.state.lastTrick.number;
      if (!this.settings.pauseAfterDay && !this.isOver) this.scheduleContinue();
    }
    this.onChange();
  }

  scheduleContinue() {
    clearTimeout(this.timer);
    const held = this.held;
    // When it is the person's lead, the finished day stays until they play.
    this.timer = setTimeout(() => {
      if (this.held === held && this.state.pending?.player !== this.you) this.continue();
    }, this.speed.dayPause);
  }

  release() {
    const w = this.wake;
    this.wake = null;
    w?.();
  }

  sleep() {
    return new Promise((resolve) => (this.wake = resolve));
  }

  async loop() {
    while (!this.stopped && !this.isOver) {
      const p = this.state.pending;
      const isBot = p && this.botPlays(p.player);
      if (!isBot || (this.held !== null && p.type === 'play')) {
        // Wait for the person, or for the finished day to be cleared.
        await this.sleep();
        continue;
      }
      const seat = p.player;
      this.thinking = seat;
      this.onChange();
      const started = Date.now();
      const level = this.setup.players[seat].level ?? 'normal';
      const moves = this.history.length;
      const action = await chooseBotAction(viewFor(this.state, seat), level, { rng: this.botRng, timeMs: HARD_THINK_MS });
      const speed = this.speed;
      const delay = p.type === 'play' ? speed.botDelay : speed.botDelay * 0.8;
      await wait(Math.max(0, delay - (Date.now() - started)));
      if (this.stopped) return;
      this.thinking = null;
      // A person who came back to their seat may have moved meanwhile.
      if (this.history.length !== moves || !this.botPlays(seat)) {
        this.onChange();
        continue;
      }
      this.apply(action);
    }
    this.thinking = null;
    this.onChange();
  }
}

/** Build a game setup from the setup form's choices. */
export function makeSetup({ seed, rules, yourName, spectate, levels, botNames }) {
  const players = [];
  if (!spectate) players.push({ name: yourName || 'You', kind: 'human', level: null });
  const botCount = 4 - players.length;
  for (let i = 0; i < botCount; i++) players.push({ name: botNames[i], kind: 'bot', level: levels[i] ?? 'normal' });
  return { seed, rules, players };
}
