// HTML for each part of the game screen. Every function returns a string;
// app.js puts them on the page and wires up the buttons.

import { cardName, isRedSuit, cardOf, rankLabel, rankOf, SUIT_NAMES, SUIT_SYMBOLS, suitOf } from '../engine/cards.js';
import { buyChoiceCount, deckSize, handCount, legalPlays, marketDeckCount } from '../engine/game.js';
import { BOT_LEVELS } from '../ai/bots.js';
import { ORDINALS, capital, endReasonText, ledgerDays, marketSlotLabels, powerHint, promptFor } from './text.js';
import { POWERS, powerForSuit, powerTitle, targetScore } from '../engine/rules.js';
import { RELEASE } from './edition.js';

/** Escape text for HTML. Every name typed by a person goes through this. */
export const esc = (v) =>
  String(v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

const HUES = [352, 205, 42, 140];

// --------------------------------------------------------------- Art

/** A tulip, drawn at the origin, about 40 wide and 90 tall (cup on top of a stem). */
export function tulipSvg({ petal = '#ef3b55', light = '#ff8a9a', stem = '#3f9e5a', flame = false } = {}) {
  return `<g>
    <path d="M0 6 C2 30 -2 52 0 84" stroke="${stem}" stroke-width="4" fill="none" stroke-linecap="round"/>
    <path d="M0 70 C-18 58 -26 40 -24 26 C-14 36 -4 50 0 64Z" fill="${stem}"/>
    <path d="M1 60 C16 50 22 36 21 24 C12 32 4 44 0 54Z" fill="${stem}" opacity=".8"/>
    <path d="M-18 0 C-21 -22 -13 -40 -6 -46 L0 -34 L6 -46 C13 -40 21 -22 18 0 C12 10 -12 10 -18 0Z" fill="${petal}"/>
    <path d="M-8 -2 C-10 -24 -4 -40 0 -48 C4 -40 10 -24 8 -2Z" fill="${light}"/>
    ${flame ? `<path d="M-12 -6 C-12 -18 -9 -28 -6 -34 M6 -36 C10 -26 12 -16 12 -6" stroke="#fff" stroke-width="2.4" fill="none" opacity=".85"/>` : ''}
  </g>`;
}

export const brandMark = `<svg viewBox="-24 -52 48 92" aria-hidden="true">${tulipSvg({ flame: true })}</svg>`;

/** The hero illustration for the start screen: a tulip field at dusk, with a windmill on the right. */
export function heroSvg() {
  const rows = [
    { y: 430, n: 17, s: 0.5, colours: ['#ef3b55', '#f5c542', '#ffffff'], fade: 0.7 },
    { y: 490, n: 14, s: 0.72, colours: ['#f5c542', '#ef3b55', '#ff7a2f'], fade: 0.88 },
    { y: 575, n: 10, s: 1, colours: ['#ef3b55', '#ffffff', '#ef3b55', '#f5c542'], fade: 1 },
  ];
  const tulips = rows
    .map((r, ri) =>
      Array.from({ length: r.n }, (_, i) => {
        const x = ((i + 0.5 + (ri % 2) * 0.4) / r.n) * 1400;
        const petal = r.colours[i % r.colours.length];
        const white = petal === '#ffffff';
        const lean = ((i * 37 + ri * 11) % 9) - 4;
        return `<g transform="translate(${x.toFixed(0)} ${r.y}) scale(${r.s}) rotate(${lean})" opacity="${r.fade}">${tulipSvg({
          petal,
          light: white ? '#ffd6dd' : 'rgba(255,255,255,.4)',
          flame: white,
        })}</g>`;
      }).join(''),
    )
    .join('');
  return `<svg class="field" viewBox="0 0 1400 660" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <circle cx="1180" cy="150" r="54" fill="#ffe7a8" opacity=".9"/>
    <path d="M0 400 C240 372 480 392 740 378 C980 366 1180 384 1400 372 V660 H0Z" fill="#1b4a3a"/>
    <g transform="translate(1040 300)">
      <path d="M-22 90 L-14 0 H14 L22 90Z" fill="#0b1d4a"/>
      <path d="M-16 4 L0 -16 L16 4Z" fill="#0b1d4a"/>
      <g stroke="#0b1d4a" stroke-width="7" stroke-linecap="round"><path d="M0 -4 L-58 -54 M0 -4 L58 -54 M0 -4 L-58 46 M0 -4 L58 46"/></g>
      <g fill="#0b1d4a" opacity=".55"><path d="M-10 -16 L-54 -56 L-44 -64 L-2 -24Z M10 -16 L54 -56 L44 -64 L2 -24Z M-10 0 L-54 40 L-44 48 L-2 8Z M10 0 L54 40 L44 48 L2 8Z"/></g>
    </g>
    <path d="M0 450 C300 432 600 456 940 442 C1140 434 1300 446 1400 440 V660 H0Z" fill="#225a43"/>
    <path d="M0 520 C340 506 700 526 1040 512 C1220 506 1340 514 1400 510 V660 H0Z" fill="#2a6b4e"/>
    ${tulips}
  </svg>`;
}

/**
 * The painting cover for the start screen (playtest edition): Thornton's tulips of 1807,
 * with four cards and the main buttons. Play submits the settings form below it.
 * @param {boolean} hasSaved whether there is a game to resume
 */
export function coverHtml(hasSaved) {
  const fan = [
    [3, 13],
    [2, 14],
    [1, 12],
    [0, 11],
  ]
    .map(([suit, rank]) => cardHtml(cardOf(suit, rank), { trump: null }))
    .join('');
  return `<section class="cover">
    <div class="coverart" aria-hidden="true"></div>
    <div class="coverwords">
      <div class="covertitle"><h1>Tulip Mania</h1><p>Haarlem, 1637</p></div>
      <div class="fan" aria-hidden="true">${fan}</div>
      <div class="coverbtns">
        ${hasSaved ? '<button type="button" class="btn primary" data-act="resume">Resume your game</button>' : ''}
        <button type="submit" form="setup-form" class="btn ${hasSaved ? 'glass' : 'primary'}">${hasSaved ? 'New game' : 'Play'}</button>
        <button type="button" class="btn glass" data-act="to-online">Play with friends</button>
        <div class="coverlinks"><button type="button" data-act="rules">How to play</button><button type="button" data-act="effects">Sound</button><button type="button" data-act="to-settings">Game settings</button></div>
      </div>
    </div>
  </section>`;
}

const backArt = `<svg viewBox="-24 -52 48 92" aria-hidden="true">${tulipSvg({ petal: '#ffffff', light: '#cfdcff', stem: '#ffffff' })}</svg>`;

const courtArt = (suit) =>
  `<svg viewBox="-24 -52 48 92" aria-hidden="true">${tulipSvg({ petal: '#ffffff', light: isRedSuit(suit) ? '#ffc2cc' : '#cfd3dc', stem: '#ffffff' })}</svg>`;

// --------------------------------------------------------------- Cards

// The Tulip Book look (playtest edition): each suit is one colour family of painted tulips,
// cut from Weinmann's Phytanthoza iconographia of 1745. Sources and scripts: art/README.md.
const TULIPS = [
  ['c1', 'c3', 'c4', 'c2'],
  ['d2', 'd1', 'd3', 'd5'],
  ['h1', 'h3', 'h5', 'h4'],
  ['s1', 's2', 's3', 's5'],
];
/** Ace, King, Queen and Jack each have a tulip to themselves; the number cards share them in turn. */
const tulipFor = (suit, rank) => `art/cards/${TULIPS[suit][rank >= 11 ? 14 - rank : rank % 4]}.webp`;

/** The trump suit that cards are marked with while drawing the screen. */
let renderTrump = null;
export function setRenderTrump(suit) {
  renderTrump = suit ?? null;
}

/**
 * A card face. As a button when `action` is given.
 * @param {number} card
 * Cards of the trump suit get a gold frame and corner.
 * @param {{ action?: string, enabled?: boolean, extra?: string, cls?: string, title?: string, small?: boolean, trump?: number | null }} [o]
 */
export function cardHtml(card, o = {}) {
  const suit = suitOf(card);
  const rank = rankOf(card);
  const r = rankLabel(rank);
  const sym = SUIT_SYMBOLS[suit];
  const trump = o.trump !== undefined ? o.trump : renderTrump;
  const isTrump = trump !== null && suit === trump;
  const cls = ['card', isRedSuit(suit) ? 'red' : '', `s${suit}`, o.small ? 'small' : '', isTrump ? 'trump' : '', o.cls ?? ''].filter(Boolean).join(' ');
  const centre = !RELEASE ? `<img class="tulip" src="${tulipFor(suit, rank)}" alt="" draggable="false">` : rank >= 11 ? `<span class="court">${courtArt(suit)}<b>${r}</b></span>` : `<span class="pip">${sym}</span>`;
  const face = `<span class="ix">${r}<i>${sym}</i></span>${centre}<span class="ix br">${r}<i>${sym}</i></span>`;
  const label = esc(cardName(card) + (isTrump ? ', trump' : ''));
  const title = o.title ? ` title="${esc(o.title)}"` : '';
  if (o.action) {
    return `<button type="button" class="${cls}" data-act="${o.action}" data-card="${card}" ${o.extra ?? ''} aria-label="${label}"${title}${o.enabled === false ? ' disabled' : ''}>${face}</button>`;
  }
  return `<span class="${cls}" data-card="${card}" role="img" aria-label="${label}"${title}>${face}</span>`;
}

export function cardBackHtml(small = false) {
  return `<span class="card back${small ? ' small' : ''}" role="img" aria-label="Face-down card"><span class="backart">${RELEASE ? backArt : '<img src="art/cards/back.webp" alt="">'}</span></span>`;
}

// --------------------------------------------------------------- Header

const speaker = (off) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500Z" fill="currentColor"/>${off ? '<path d="m16 9 5 6m0-6-5 6"/>' : '<path d="M15.500 9a4 4 0 0 1 0 6m2.500-8.500a8 8 0 0 1 0 11"/>'}</svg>`;

export function headerHtml(ctl, muted = false) {
  const s = ctl.visibleState;
  const left = marketDeckCount(s);
  const plural = (n) => `${n} bulb${n === 1 ? '' : 's'}`;
  let crash;
  if (s.phase === 'over') crash = '<span class="chip crash">The crash</span>';
  else if (s.rules.endCondition === 'targetScore') {
    const market = left > 0 ? `${left} in the market deck` : s.market.faceUp.length > 0 ? `last ${plural(s.market.faceUp.length)} for sale` : 'market empty';
    crash = `<span>First to <b>${targetScore(s.rules)}</b> points wins</span><span>${esc(market)}</span>`;
  }
  else if (s.rules.endCondition === 'marketEmpty') crash = left === 0 ? '<span class="chip crash">Last day</span>' : `<span><b>${left}</b> ${plural(left).replace(/^\d+ /, '')} until the crash</span>`;
  else if (left > 0) crash = `<span><b>${left}</b> ${plural(left).replace(/^\d+ /, '')} left in the market deck</span>`;
  else if (s.market.faceUp.length > 0) crash = `<span class="chip crash">Last ${plural(s.market.faceUp.length)} for sale</span>`;
  else crash = '<span class="chip crash">Market gone: 3rd rots too</span>';
  return `<div class="brand">${brandMark}<span>Tulip Mania</span></div>
    <div class="status" role="status">
      <span>Day <b>${s.trickNumber}</b></span>
      ${crash}
      <span class="chip trump">${s.trump === null ? 'No trumps' : `<span class="s" aria-hidden="true">${SUIT_SYMBOLS[s.trump]}</span>${esc(capital(SUIT_NAMES[s.trump]))} are trumps`}</span>
    </div>
    <div class="row">
      ${RELEASE ? '' : `<button class="btn ghost mute" data-act="mute" aria-pressed="${muted}" aria-label="Sound" title="Turn sound ${muted ? 'on' : 'off'}">${speaker(muted)}</button>`}
      <button class="btn ghost" data-act="rules">Rules</button>
      <button class="btn ghost" data-act="menu">Menu</button>
    </div>`;
}

// --------------------------------------------------------------- Seats and trick

/** Seat position on screen: 0 bottom (you), then clockwise in play order. */
export const screenPos = (ctl, seat) => (seat - (ctl.you ?? 0) + 4) % 4;

export function seatHtml(ctl, seat, inDock = false) {
  const s = ctl.visibleState;
  const p = s.players[seat];
  const setup = ctl.setup.players[seat];
  const turn = s.pending?.player === seat && s.phase !== 'over';
  const isYou = seat === ctl.you;
  const tag = isYou
    ? 'You'
    : setup.kind === 'bot'
      ? `${BOT_LEVELS[setup.level]?.label ?? 'Normal'} bot`
      : setup.kind === 'remote'
        ? ctl.away?.has(seat)
          ? 'Away: computer plays'
          : 'Friend'
        : ctl.online === 'guest'
          ? 'Host'
          : 'Player';
  const thinking = ctl.thinking === seat ? '<span class="thinking">Thinking</span>' : '';
  const open =
    ctl.settings.openHands && !isYou && p.hand
      ? `<div class="openhand" aria-label="${esc(p.name)}'s hand">${p.hand.map((c) => cardHtml(c, { small: true })).join('')}</div>`
      : '';
  return `<section class="seat ${inDock ? 'mine' : `pos-${screenPos(ctl, seat)}`}${turn ? ' turn' : ''}" aria-label="${esc(isYou ? 'You' : p.name)}">
    <div class="who"><span class="av" style="--hue:${HUES[seat]}">${esc(p.name.charAt(0).toUpperCase())}</span><b>${esc(p.name)}</b>${isYou && p.name === 'You' ? '' : `<small>${esc(tag)}</small>`}</div>
    <div class="nums"><span class="pts" aria-label="${p.score} points">${p.score}</span>${p.streak > 0 ? `<span class="streak">Streak ${p.streak}</span>` : ''}${thinking}</div>
    <div class="meta"><span>Hand ${handCount(p)}</span><button class="linkish" data-act="pile" data-seat="${seat}" aria-label="Discard pile: ${p.discard.length} cards. Show it">Discard ${p.discard.length}</button><span class="dk">Deck ${deckSize(p)}</span></div>
    ${open}
  </section>`;
}

const PLACE_REWARD = (s, place, card) => {
  if (place === 0) return '1st';
  if (place === 1) return `2nd · ${powerTitle(powerForSuit(s.rules, suitOf(card)))}`;
  if (place === 2) return s.lastTrick?.thirdRotted ? '3rd · Rots' : s.lastTrick?.thirdNothing ? '3rd · Nothing' : '3rd · Buys';
  if (s.rules.rotting === 'optional') return s.lastTrick?.fourthKept ? '4th · Kept' : s.pending?.type === 'rot' ? '4th · Rot?' : '4th · Rots';
  return '4th · Rots';
};

/** The trick in the middle of the table: the day being played, or the finished one being shown. */
export function trickHtml(ctl) {
  const s = ctl.visibleState;
  // A finished day stays on the table only while its rewards and choices are being settled:
  // once everyone has chosen, the middle is cleared for the next lead.
  const showFinished = (s.resolution || s.phase === 'over') && s.lastTrick;
  const t = showFinished ? s.lastTrick : s.trick;
  const plays = t ? t.plays : [];
  const ledSuit = t?.ledSuit ?? null;
  const placeOf = new Map();
  if (showFinished) t.placements.forEach((seat, i) => placeOf.set(seat, i));
  const slots = [0, 1, 2, 3]
    .map((seat) => {
      const play = plays.find((pl) => pl.player === seat);
      const isLatest = !showFinished && play && plays.at(-1) === play;
      const inner = play ? cardHtml(play.card, { cls: isLatest ? 'fresh' : '', trump: showFinished ? t.trump : s.trump }) : '';
      const place = placeOf.has(seat) ? `<span class="place p${placeOf.get(seat) + 1}">${esc(PLACE_REWARD(s, placeOf.get(seat), play.card))}</span>` : '';
      return `<div class="slot at-${screenPos(ctl, seat)}" aria-label="${esc(s.players[seat].name)}">${inner}${place}</div>`;
    })
    .join('');
  // The token always shows trumps as they are now; finished cards keep the marks of their day.
  const shownTrump = s.trump;
  const token =
    shownTrump === null
      ? `<span class="tmark none" aria-label="No trumps">–</span><b>No trumps</b>`
      : `<span class="tmark s${shownTrump}${isRedSuit(shownTrump) ? ' red' : ''}" aria-hidden="true">${SUIT_SYMBOLS[shownTrump]}</span><b>${esc(capital(SUIT_NAMES[shownTrump]))}</b>`;
  const led = ledSuit === null ? '' : `<small>${SUIT_SYMBOLS[ledSuit]} led</small>`;
  const label = shownTrump === null ? 'No trumps' : `Trumps: ${SUIT_NAMES[shownTrump]}`;
  const flash = ctl.trumpFlashUntil > Date.now() ? ' flash' : '';
  return `<div class="trick" aria-label="Cards played this day">${slots}<div class="trickcenter${flash}" title="${esc(label)}">${token.replace('</b>', ' trumps</b>')}${led}</div></div>`;
}

// --------------------------------------------------------------- Dock: prompt and hand

export function dockHtml(ctl, errorText) {
  const s = ctl.visibleState;
  const you = ctl.you;
  const parts = [];
  if (you !== null) parts.push(seatHtml(ctl, you, true));
  const prompt = you === null ? null : promptFor(s, you);
  const pending = s.pending;

  if (s.phase === 'over') {
    parts.push(`<div class="prompt"><h2>The crash</h2><p>${esc(endReasonText(ctl.state, you))}</p><button class="btn primary" data-act="results">See the results</button></div>`);
  } else if (ctl.held !== null && !(prompt && pending.type === 'play')) {
    const lt = s.lastTrick;
    const winner = s.players[lt.placements[0]].name;
    const next = ctl.canContinue === false ? '<p class="muted">The next day starts in a moment.</p>' : '<button class="btn primary" data-act="continue">Next day</button>';
    parts.push(`<div class="prompt"><h2>Day ${lt.number}</h2><p>${esc(lt.placements[0] === you ? 'You won the day.' : `${winner} won the day.`)}</p>${next}</div>`);
  } else if (prompt) {
    const sending = ctl.sent !== undefined && ctl.sent !== null ? '<p class="muted">Sending your move…</p>' : '';
    parts.push(`<div class="prompt yours"><h2>${esc(prompt.title)}</h2><p>${esc(prompt.detail)}</p>${sending}</div>`);
  } else if (pending) {
    const name = s.players[pending.player].name;
    const doing = { play: 'to play', buy: 'to buy a bulb', recall: 'to replant', chooseTrump: 'to choose trumps', rot: 'to decide whether their bulb rots' }[pending.type];
    parts.push(`<div class="prompt"><h2>${esc(name)}</h2><p>Waiting for ${esc(name)} ${doing}.</p></div>`);
  }
  if (errorText) parts.push(`<p class="error" role="alert">${esc(errorText)}</p>`);

  if (prompt && pending.type === 'chooseTrump') {
    parts.push(
      `<div class="choices" role="group" aria-label="Choose trumps">${[0, 1, 2, 3]
        .map(
          (suit) =>
            `<button class="suitbtn s${suit}${isRedSuit(suit) ? ' red' : ''}" data-act="trump" data-suit="${suit}" aria-pressed="${s.trump === suit}">${SUIT_SYMBOLS[suit]}<small>${SUIT_NAMES[suit]}${s.trump === suit ? ' (now)' : ''}</small></button>`,
        )
        .join('')}</div>`,
    );
  }
  if (prompt && pending.type === 'recall') {
    const discard = s.players[you].discard;
    parts.push(
      `<div class="choices" role="group" aria-label="Your discard pile">${discard.map((c) => cardHtml(c, { action: 'recall', cls: 'choice' })).join('')}${pending.optional ? '<button class="btn" data-act="recall-none">Don’t replant</button>' : ''}</div>`,
    );
  }
  if (prompt && pending.type === 'rot') {
    parts.push(
      `<div class="row rotchoice" role="group" aria-label="Let your card rot?">${cardHtml(pending.card, { small: true })}<button class="btn primary" data-act="rot-yes">Let it rot</button><button class="btn" data-act="rot-no">Keep it</button></div>`,
    );
  }
  if (prompt && pending.type === 'buy') {
    parts.push(`<div class="choices" role="group" aria-label="Cards you may take">${pending.choices.map((c) => cardHtml(c, { action: 'buy', cls: 'choice' })).join('')}</div>`);
  }

  if (you !== null) {
    const me = s.players[you];
    const canPlay = prompt && pending.type === 'play' && (ctl.sent === undefined || ctl.sent === null);
    const legal = canPlay ? new Set(legalPlays(s, you)) : new Set();
    const cards = me.hand
      .map((c) => {
        const title = `${cardName(c)}. If it comes 2nd: ${powerHint(s, c)}.`;
        return canPlay ? cardHtml(c, { action: 'play', enabled: legal.has(c), title }) : cardHtml(c, { title });
      })
      .join('');
    parts.push(`<div class="hand" role="group" aria-label="Your hand">${cards || '<span class="muted">Your hand is empty.</span>'}</div>`);
    parts.push(
      `<p class="handnote">Your deck: ${deckSize(me)} card${deckSize(me) === 1 ? '' : 's'}, ${me.hand.length} in hand and <button class="linkish" data-act="pile" data-seat="${you}">${me.discard.length} in your discard pile</button>.</p>`,
    );
  }
  return parts.join('');
}

// --------------------------------------------------------------- Market and ledger

export function marketHtml(ctl) {
  const s = ctl.visibleState;
  const labels = marketSlotLabels(s.rules.marketSize);
  const you = ctl.you;
  const buying = you !== null && s.pending?.type === 'buy' && s.pending.player === you;
  const allowed = buying ? new Set(s.pending.choices) : new Set();
  const myLimit = you !== null && s.phase !== 'over' ? buyChoiceCount(s, you) : 0;
  const cells = s.market.faceUp
    .map((c, i) => {
      const ok = buying ? allowed.has(c) : i < myLimit;
      const label = s.pending?.reason === 'rescue' && buying ? 'Yours to take' : labels[i];
      const card = buying && allowed.has(c) ? cardHtml(c, { action: 'buy', cls: 'choice' }) : cardHtml(c);
      return `<div class="cell${ok ? ' ok' : ''}">${card}<span>${esc(label)}</span></div>`;
    })
    .join('');
  const left = marketDeckCount(s);
  const deckCell = `<div class="cell">${left > 0 ? cardBackHtml() : '<span class="card back" style="opacity:.25" aria-hidden="true"></span>'}<span class="decktag">${left} left</span></div>`;
  const gone = s.market.faceUp.length === 0 && s.rules.endCondition !== 'marketEmpty';
  const limitText = gone
    ? s.rules.endCondition === 'targetScore'
      ? 'Every bulb has been sold. 3rd place gets nothing now.'
      : "Every bulb has been sold. 3rd place's bulb now rots too, and the game ends when someone runs out of bulbs."
    : you === null || s.phase === 'over'
      ? 'The lowest card is open to anyone; better cards need a better score position.'
      : `If you come 3rd now, you may choose from the ${myLimit === 1 ? 'cheapest card only' : `cheapest ${myLimit}`}.`;
  return `<h2>Bulb market</h2><p class="muted" style="margin:0">${esc(limitText)}</p><div class="mkt">${deckCell}${cells}</div>`;
}

export function ledgerHtml(ctl) {
  const s = ctl.visibleState;
  const days = ledgerDays(s, ctl.you);
  return days
    .map((d) => `${d.day > 0 ? `<h3>Day ${d.day}</h3>` : ''}${d.lines.map((l) => `<p class="${l.kind}">${esc(l.text)}</p>`).join('')}`)
    .join('');
}

// --------------------------------------------------------------- Dialog bodies

export function pileHtml(ctl, seat) {
  const s = ctl.visibleState;
  const p = s.players[seat];
  const isYou = seat === ctl.you;
  const name = isYou ? 'Your' : `${p.name}'s`;
  const owned = isYou || ctl.settings.openHands ? p.hand.concat(p.discard) : null;
  return `<p class="muted">Discard piles are face up, so everyone can look through them.</p>
    <h3>${esc(name)} discard pile (${p.discard.length})</h3>
    <div class="pile">${p.discard.length ? p.discard.map((c) => cardHtml(c)).join('') : '<span class="muted">Empty.</span>'}</div>
    ${owned ? `<h3>${esc(name)} whole deck (${owned.length})</h3><div class="pile">${[...owned].sort((a, b) => suitOf(a) - suitOf(b) || rankOf(a) - rankOf(b)).map((c) => cardHtml(c, { small: true })).join('')}</div>` : ''}`;
}

export function resultsHtml(ctl) {
  const s = ctl.state;
  const r = s.result;
  const top = Math.max(1, ...r.scores);
  const bars = r.ranking
    .map((i) => {
      const p = s.players[i];
      const name = i === ctl.you ? `${p.name} (you)` : p.name;
      return `<div class="bar${r.winners.includes(i) ? ' win' : ''}"><span>${esc(name)}</span><span class="fill" style="width:${((p.score / top) * 100).toFixed(1)}%"></span><span>${p.score}</span></div>`;
    })
    .join('');
  const head = r.winners.length > 1 ? 'A shared win' : r.winners[0] === ctl.you ? 'You won!' : `${s.players[r.winners[0]].name} won`;
  const rows = r.ranking
    .map((i) => {
      const p = s.players[i];
      return `<tr><td>${esc(p.name)}</td><td>${p.stats.first}</td><td>${p.bestStreak}</td><td>${p.stats.bought}</td><td>${p.stats.rotted}</td><td>${p.stats.rescues}</td><td>${handCount(p) + p.discard.length}</td></tr>`;
    })
    .join('');
  return {
    head,
    body: `<p>${esc(endReasonText(s, ctl.you))}</p>
    <div class="bars">${bars}</div>
    <h3>How the game went</h3>
    <div class="scroll"><table><thead><tr><th>Player</th><th>Days won</th><th>Best streak</th><th>Bought</th><th>Rotted</th><th>Fresh starts</th><th>Final deck</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${resultButtons(ctl)}
    <p class="muted" id="copy-note" aria-live="polite"></p>`,
  };
}

function resultButtons(ctl) {
  if (ctl.online === 'guest') {
    return `<p class="muted">If ${esc(ctl.hostName || 'the host')} starts another game at this table, it will open here.</p>
    <div class="row" style="margin-top:18px"><button class="btn" data-act="newgame">Leave the table</button></div>`;
  }
  if (ctl.online === 'host') {
    return `<div class="row" style="margin-top:18px">
      <button class="btn primary" data-act="again">Play again at this table</button>
      <button class="btn" data-act="newgame">Close the table</button>
    </div>`;
  }
  return `<div class="row" style="margin-top:18px">
      <button class="btn primary" data-act="again">Play again</button>
      <button class="btn" data-act="newgame">${RELEASE ? 'Main screen' : 'Change settings'}</button>
      ${RELEASE ? '' : '<button class="btn ghost" data-act="copyrecord">Copy game record</button>'}
    </div>`;
}

export function placeTableHtml(rules) {
  const powers = [0, 1, 2, 3]
    .map((suit) => {
      const power = powerForSuit(rules, suit);
      const detail = {
        [POWERS.TRUMPS]: 'choose the trump suit',
        [POWERS.BANK]: `score ${rules.bankPoints} point${rules.bankPoints === 1 ? '' : 's'}`,
        [POWERS.RECALL]: 'take a card from your discard pile back into your hand',
        [POWERS.LEAD]: 'lead the next day',
      }[power];
      return `<li><b>${SUIT_SYMBOLS[suit]} ${SUIT_NAMES[suit]}</b>: ${esc(powerTitle(power))}, ${esc(detail)}.</li>`;
    })
    .join('');
  return `<div class="places">
    <div><b class="n">1st</b><span><b>Win the day.</b> Score points on a streak: 1 for a first win, then 2, 3 and so on for each win in a row. A day you don't win resets your streak.</span></div>
    <div><b class="n">2nd</b><span><b>Use the power of your card's suit:</b><ul style="margin:4px 0 0">${powers}</ul></span></div>
    <div><b class="n">3rd</b><span><b>Buy a bulb</b> from the market into your discard pile. The better your place in the overall scores, the more of the market you may choose from.</span></div>
    ${
      rules.rotting === 'optional'
        ? `<div><b class="n">4th</b><span><b>Your bulb may rot:</b> choose whether the card you played leaves the game, to thin out your deck. Your last card never rots.</span></div>`
        : `<div><b class="n">4th</b><span><b>Your bulb rots:</b> the card you played leaves the game. If it was your last card, take ${rules.rescueChoice === 'lowest' ? 'the cheapest' : 'any'} market card as a fresh start.</span></div>`
    }
  </div>`;
}

export { ORDINALS };
