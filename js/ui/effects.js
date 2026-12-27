// What a player hears and sees when something happens in the game.
//
// The screen is redrawn often, so nothing here animates the real cards: copies fly
// across a layer of their own (#fx) above the game, which never blocks a tap.
// planEffects() decides what happens and when; EffectsPlayer carries it out.

import { makeSound, soundIsOn } from './sounds.js';
import { cardHtml, screenPos } from './view.js';
import { SUIT_SYMBOLS } from '../engine/cards.js';

/** Time a card takes to reach the table; the day's rewards follow it. */
const LAND_MS = 380;
/** Gap between one reward and the next. */
const STEP_MS = 520;
/** More new events than this means a game was loaded, not played. */
const MAX_FRESH = 24;

/**
 * Turn new log events into a timed list of effects.
 * @param {any[]} events new events, oldest first
 * @returns {{ at: number, kind: string, event: any }[]}
 */
export function planEffects(events) {
  const kinds = { gameStart: 'shuffle', play: 'play', score: 'win', bank: 'bank', lead: 'lead', trumpChange: 'trump', recall: 'replant', buy: 'buy', rot: 'rot', reshuffle: 'shuffle', followStart: 'follow', gameOver: 'crash' };
  const plan = [];
  let at = 0;
  let shuffled = false;
  for (const event of events) {
    const kind = kinds[event?.type];
    if (!kind) continue;
    if (kind === 'replant' && (event.card === null || event.card === undefined)) continue;
    if (kind === 'trump' && event.from === event.to) continue;
    if (kind === 'shuffle') {
      if (shuffled) continue; // several players often reshuffle at once: one riffle is enough
      shuffled = true;
    }
    plan.push({ at, kind, event });
    at += kind === 'play' ? LAND_MS : STEP_MS;
  }
  return plan;
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class EffectsPlayer {
  /** @param {() => { sound: boolean, volume: number, motion: boolean, sounds: Record<string, boolean> }} settings */
  constructor(settings) {
    this.settings = settings;
    this.timers = new Set();
    /** Where each card was on screen before the latest redraw. */
    this.places = new Map();
    this.wasYourTurn = false;
  }

  get moves() {
    return this.settings().motion && !reduced() && !document.hidden;
  }

  /** Stop everything, when leaving or restarting a game. */
  reset() {
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.places.clear();
    this.wasYourTurn = false;
    document.getElementById('fx')?.replaceChildren();
    document.getElementById('fx-hide')?.remove();
  }

  /** Remember where the cards are, just before the screen is redrawn. */
  before() {
    if (!this.moves) return;
    this.places.clear();
    for (const part of ['market', 'hand', 'trick']) {
      const root = part === 'market' ? document.getElementById('market') : document.querySelector(`.${part}`);
      root?.querySelectorAll('[data-card]').forEach((el) => this.places.set(`${part}:${el.getAttribute('data-card')}`, el.getBoundingClientRect()));
    }
  }

  /** Respond to what just happened. Call it after the redraw. */
  after(events, ctl) {
    const p = ctl.visibleState.pending;
    const yourTurn = !ctl.isOver && ctl.you !== null && p?.player === ctl.you;
    if (yourTurn && !this.wasYourTurn) this.later(events.length ? LAND_MS + 200 : 0, () => this.sound('turn'));
    this.wasYourTurn = yourTurn;
    if (!events.length || events.length > MAX_FRESH) return;
    const places = new Map(this.places);
    for (const { at, kind, event } of planEffects(events)) {
      const go = () => {
        this.sound(kind, event.streak);
        if (this.moves) this.show(kind, event, ctl, places);
      };
      if (at === 0) go();
      else this.later(at, go);
    }
  }

  sound(id, n = 1) {
    const s = this.settings();
    if (document.hidden && id !== 'turn') return;
    if (soundIsOn(s, id)) makeSound(id, s.volume, n);
  }

  later(ms, fn) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }

  // ------------------------------------------------------------- pictures

  layer() {
    let el = document.getElementById('fx');
    if (!el) {
      el = document.createElement('div');
      el.id = 'fx';
      el.setAttribute('aria-hidden', 'true');
      document.body.append(el);
    }
    return el;
  }

  /** Where a player's name plate is. */
  seatRect(ctl, seat) {
    const el = seat === ctl.you ? document.querySelector('.seat.mine') : document.querySelector(`.pos-${screenPos(ctl, seat)}`);
    return el?.getBoundingClientRect() ?? null;
  }

  slotRect(ctl, seat) {
    return document.querySelector(`.slot.at-${screenPos(ctl, seat)}`)?.getBoundingClientRect() ?? null;
  }

  /** Put something on the layer, animate it, then take it away. */
  add(html, { x, y, w = 0 }, frames, options) {
    const el = document.createElement('div');
    el.className = 'fxitem';
    el.innerHTML = html;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    if (w) el.style.setProperty('--cw', `${w}px`);
    this.layer().append(el);
    const a = el.animate(frames, { fill: 'both', easing: 'cubic-bezier(.2,.8,.3,1)', ...options });
    a.onfinish = () => el.remove();
    a.oncancel = () => el.remove();
    return el;
  }

  /** A few words or a number that float up and fade. */
  words(text, rect, cls = '') {
    if (!rect) return;
    this.add(`<b class="fxwords ${cls}">${text}</b>`, middle(rect), [
      { transform: 'translate(-50%,-50%) scale(1.9)', opacity: 0 },
      { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.2 },
      { transform: 'translate(-50%,-70%) scale(1)', opacity: 1, offset: 0.75 },
      { transform: 'translate(-50%,-130%) scale(.9)', opacity: 0 },
    ], { duration: 1300 });
  }

  petals(count, rect) {
    for (let i = 0; i < count; i++) {
      const spin = Math.random() * 600;
      if (rect) {
        const a = Math.random() * Math.PI * 2;
        const d = 60 + Math.random() * 110;
        const end = `translate(${Math.cos(a) * d}px,${Math.sin(a) * d + 60}px) rotate(${spin}deg)`;
        this.add('<i class="petal"></i>', middle(rect), [{ transform: 'none', opacity: 1 }, { transform: end, opacity: 0 }], { duration: 900 + Math.random() * 700, easing: 'ease-out' });
      } else {
        const end = `translate(${Math.random() * 120 - 60}px,${innerHeight + 80}px) rotate(${spin}deg)`;
        this.add('<i class="petal"></i>', { x: Math.random() * innerWidth, y: -40 }, [{ transform: 'none' }, { transform: end }], { duration: 1700 + Math.random() * 1600, delay: Math.random() * 1100, easing: 'ease-in' });
      }
    }
  }

  /** Hide the real card on the table while its copy is still in the air. */
  hideSlot(pos) {
    document.getElementById('fx-hide')?.remove();
    const style = document.createElement('style');
    style.id = 'fx-hide';
    style.textContent = `.slot.at-${pos} .card{visibility:hidden}`;
    document.head.append(style);
    this.later(LAND_MS - 40, () => style.remove());
  }

  /** A copy of a card that travels between two places. */
  fly(card, from, to, { via = '', duration = 700, spin = 0, trump = null } = {}) {
    if (!from || !to) return;
    const w = to.width;
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const mid = via ? [{ transform: via, offset: 0.35, easing: 'ease-in-out' }, { transform: via, offset: 0.6 }] : [];
    this.add(cardHtml(card, { trump }), { x: to.left, y: to.top, w }, [
      { transform: `translate(${dx}px,${dy}px) rotate(${spin}deg) scale(${from.width / w || 1})` },
      ...mid,
      { transform: 'none' },
    ], { duration });
  }

  show(kind, e, ctl, places) {
    const you = e.player === ctl.you;
    const seat = e.player === undefined ? null : this.seatRect(ctl, e.player);
    const slot = e.player === undefined ? null : this.slotRect(ctl, e.player);
    const table = document.getElementById('table')?.getBoundingClientRect();
    /** A card-sized place in the middle of something. */
    const cardAt = (rect, w = slot?.width ?? 60) => rect && new DOMRect(rect.left + rect.width / 2 - w / 2, rect.top + rect.height / 2 - w * 0.7, w, w * 1.4);
    switch (kind) {
      case 'play': {
        const from = (you && places.get(`hand:${e.card}`)) || cardAt(seat);
        if (!from || !slot) return;
        this.hideSlot(screenPos(ctl, e.player));
        this.fly(e.card, from, slot, { duration: LAND_MS, spin: you ? 0 : -14, trump: ctl.visibleState.trump });
        return;
      }
      case 'win':
        this.petals(Math.min(34, 5 + e.streak * 5), slot ?? seat);
        this.words(`+${e.points}`, slot ?? seat, 'big');
        return;
      case 'bank':
        return this.words('+1', seat, 'big');
      case 'lead':
        return this.words('Leads next', seat);
      case 'buy': {
        const from = onScreen(places.get(`market:${e.card}`)) ?? (table && new DOMRect(table.left + table.width / 2 - 30, innerHeight, 60, 84));
        const to = cardAt(seat);
        if (!table || !to) return;
        const mx = table.left + table.width / 2 - to.left - to.width / 2;
        const my = table.top + table.height / 2 - to.top - to.height / 2;
        this.fly(e.card, from, to, { via: `translate(${mx}px,${my}px) scale(1.5)`, duration: 1250 });
        this.later(420, () => this.words('Sold', table, 'stamp'));
        return;
      }
      case 'rot': {
        const at = places.get(`trick:${e.card}`) ?? slot;
        if (!at) return;
        this.add(cardHtml(e.card, { trump: null }), { x: at.left, y: at.top, w: at.width }, [
          { transform: 'none', filter: 'none', opacity: 1 },
          { transform: 'rotate(7deg) translateY(8px)', filter: 'sepia(.9) saturate(.5) brightness(.55)', opacity: 1, offset: 0.65 },
          { transform: 'rotate(16deg) translateY(60px)', filter: 'sepia(1) saturate(.3) brightness(.35)', opacity: 0 },
        ], { duration: 1400, easing: 'ease-in' });
        this.petals(5, at);
        return;
      }
      case 'replant': {
        const to = (you && document.querySelector(`.hand [data-card="${e.card}"]`)?.getBoundingClientRect()) || cardAt(seat);
        if (to) this.fly(e.card, new DOMRect(to.left, to.top + 150, to.width * 0.6, to.height * 0.6), to, { duration: 800 });
        return;
      }
      case 'trump':
        if (table && e.to !== null) {
          this.add(`<span class="fxcoin s${e.to}">${SUIT_SYMBOLS[e.to]}</span>`, middle(table), [
            { transform: 'translate(-50%,-50%) rotateY(0) scale(.4)', opacity: 0 },
            { transform: 'translate(-50%,-50%) rotateY(1080deg) scale(1)', opacity: 1, offset: 0.7 },
            { transform: 'translate(-50%,-50%) rotateY(1080deg) scale(1)', opacity: 1, offset: 0.88 },
            { transform: 'translate(-50%,-50%) rotateY(1080deg) scale(.5)', opacity: 0 },
          ], { duration: 1500 });
        }
        return;
      case 'crash':
        return this.petals(46, null);
      default:
    }
  }
}

const middle = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
const onScreen = (r) => (r && r.bottom > 0 && r.top < innerHeight ? r : null);
