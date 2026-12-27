// The app: the start screen, the game screen and its dialogs, saving and resuming.

import { createRng, randomSeed } from '../engine/rng.js';
import { DEFAULT_RULES, normalizeRules, TARGET_SCORES } from '../engine/rules.js';
import { BOT_LEVELS, pickBotNames } from '../ai/bots.js';
import { GameController, makeSetup, SPEEDS } from './controller.js';
import { rulesHtml } from './rules-text.js';
import { describeEvent, resultSummary } from './text.js';
import { DIRECT, RELEASE } from './edition.js';

/** The website edition's address, once there is one (offered where online play can't work). */
const WEBSITE = 'https://marktinsley-gif.github.io/tulip-mania/';
import { DEFAULT_EFFECTS, makeSound, normalizeEffects, SOUNDS, unlock } from './sounds.js';
import { EffectsPlayer } from './effects.js';
import { getRoom, GuestTable, HostTable, OnlineError } from '../net/table.js';
import { normalizeCode } from '../net/wire.js';
import { SUIT_NAMES, SUIT_SYMBOLS } from '../engine/cards.js';
import { capital } from './text.js';
import { coverHtml, dockHtml, esc, placeTableHtml, setRenderTrump, headerHtml, heroSvg, ledgerHtml, marketHtml, pileHtml, resultsHtml, seatHtml, trickHtml } from './view.js';

// Each edition keeps its own saved game and settings.
const SAVE_KEY = RELEASE ? 'tulip-mania/release/save/v1' : 'tulip-mania/save/v1';
const PREFS_KEY = RELEASE ? 'tulip-mania/release/prefs/v1' : 'tulip-mania/prefs/v1';

// Bumped when the playtest's default rules change, so saved choices start from the new defaults.
const RULES_VERSION = 6;

const DEFAULT_PREFS = {
  rulesVersion: RULES_VERSION,
  yourName: '',
  spectate: false,
  levels: ['normal', 'normal', 'normal'],
  rules: { ...DEFAULT_RULES },
  table: { speed: 'normal', pauseAfterDay: false, openHands: false },
  lastCode: '',
  effects: { ...DEFAULT_EFFECTS },
};

// The Tulip Book look, the sounds and the animations are in the playtest edition for now.
document.body.classList.toggle('look-book', !RELEASE);

const app = document.getElementById('app');
const dialogRoot = document.getElementById('dialog-root');
const live = document.getElementById('live');

let prefs = loadJson(PREFS_KEY, null) ?? structuredClone(DEFAULT_PREFS);
const keepRules = prefs.rulesVersion === RULES_VERSION ? (prefs.rules ?? {}) : {};
prefs = { ...structuredClone(DEFAULT_PREFS), ...prefs, rulesVersion: RULES_VERSION, rules: { ...DEFAULT_RULES, ...keepRules }, table: { ...DEFAULT_PREFS.table, ...(prefs.table ?? {}) } };
try {
  prefs.rules = normalizeRules(prefs.rules);
} catch {
  prefs.rules = { ...DEFAULT_RULES };
}
if (RELEASE) {
  // The friends edition plays the agreed rules, with only the game length to choose, and no testing tools.
  prefs = { ...prefs, spectate: false, rules: { ...DEFAULT_RULES, gameLength: prefs.rules.gameLength ?? DEFAULT_RULES.gameLength }, table: { ...prefs.table, openHands: false } };
}

prefs.effects = normalizeEffects(prefs.effects);
/** @type {EffectsPlayer | null} */
const effects = RELEASE ? null : new EffectsPlayer(() => prefs.effects);

/** @type {any} The game on screen: a GameController, or a GuestTable on a friend's device. */
let ctl = null;
/** @type {HostTable | GuestTable | null} The online table, when playing on several devices. */
let table = null;
/** Whether this view can reach the platform's room: 'checking', 'yes' or 'no'. */
let onlineAvailable = 'checking';
let shownGameId = null;
let screen = 'home';
let errorText = '';
let lastAnnounced = 0;

// ------------------------------------------------------------------ storage

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be unavailable (private browsing, sandbox). The game still works.
  }
}

function persist() {
  saveJson(PREFS_KEY, prefs);
  if (!ctl || ctl.online === 'guest') return; // a friend's device keeps no copy of the host's game
  const data = ctl.isOver ? null : ctl.save();
  if (data && table instanceof HostTable) data.online = table.saveData();
  saveJson(SAVE_KEY, data);
}

/** @type {any} */ (window).claude?.hot?.snapshot?.(() => ({ screen: table ? 'home' : screen, prefs, save: ctl && !table && !ctl.isOver ? ctl.save() : null }));

// ------------------------------------------------------------------ start screen

function renderHome() {
  effects?.reset();
  screen = 'home';
  document.title = 'Tulip Mania';
  const saved = loadJson(SAVE_KEY, null);
  const r = prefs.rules;
  const opt = (value, label, current) => `<option value="${esc(value)}"${String(current) === String(value) ? ' selected' : ''}>${esc(label)}</option>`;
  const levelOptions = (cur) => Object.entries(BOT_LEVELS).map(([k, v]) => opt(k, v.label, cur)).join('');
  app.innerHTML = `
  <div class="home">
    ${RELEASE ? `<section class="hero">
      ${heroSvg()}
      <div class="words">
        <h1>Tulip Mania</h1>
        <p>A trick-taking deck-builder for four speculators, played with a standard deck. Win days in a row to ride the boom, buy better bulbs and let weak ones rot, before the market crashes.</p>
      </div>
    </section>` : coverHtml(Boolean(saved))}
    <form class="setup${RELEASE ? ' release' : ''}" id="setup-form" novalidate>
      <div class="box">
        <h2>Players</h2>
        <div class="field"><label for="you-name">Your name</label><input type="text" id="you-name" maxlength="20" autocomplete="nickname" placeholder="You" value="${esc(prefs.yourName)}"></div>
        ${RELEASE ? '' : `<label class="check"><input type="checkbox" id="spectate"${prefs.spectate ? ' checked' : ''}><span>Watch four computer players instead of playing</span></label>`}
        <div class="field"><span class="lbl">${RELEASE ? 'Your opponents' : 'Computer players'}</span>
          ${[0, 1, 2, 3]
            .map(
              (i) =>
                `<div class="opp" data-opp="${i}"${i === 3 && !prefs.spectate ? ' hidden' : ''}><label for="opp-${i}">Seat ${i + (prefs.spectate ? 1 : 2)}</label><select id="opp-${i}">${levelOptions(prefs.levels[i] ?? 'normal')}</select></div>`,
            )
            .join('')}
          <span class="help">Easy makes the odd mistake. Normal weighs the odds of each place. Hard plays out hundreds of imagined games before each move, and takes about a second.</span>
        </div>
        ${RELEASE ? `${lengthFieldHtml(r)}<div class="field"><label for="speed">Computer speed</label><select id="speed">${Object.entries(SPEEDS).map(([k, v]) => opt(k, v.label, prefs.table.speed)).join('')}</select></div>
        <label class="check"><input type="checkbox" id="pause"${prefs.table.pauseAfterDay ? ' checked' : ''}><span>Pause after each day until I press Next day</span></label>
` : ''}
      </div>
      ${RELEASE ? `<div class="box">
        <h2>How a day works</h2>
        <p style="margin:0 0 8px">Everyone plays one card${prefs.rules.mustFollowSuit ? ', following suit if they can' : prefs.rules.followFrom > 0 ? ` (any card you like until someone has ${prefs.rules.followFrom} points, then following suit if they can)` : ' (any card you like)'}, and every place gets something:</p>
        ${placeTableHtml(prefs.rules)}
        <p class="muted" style="margin:0">Your cards go to your own discard pile, and come back when your hand runs out. The first to reach the target score wins.</p>
      </div>` : `<div class="box">
        <h2>Rules to test</h2>
        <div class="field"><label for="suit-powers">2nd-place powers</label><select id="suit-powers">
          ${opt('heartsLead', 'Clubs choose trumps, hearts lead next, spades replant', r.suitPowers)}
          ${opt('original', 'Clubs choose trumps, hearts replant, spades lead next', r.suitPowers)}
          ${opt('swapped', 'Clubs lead next, spades choose trumps', r.suitPowers)}
        </select></div>
        <div class="field"><label for="start-trump">Starting trumps</label><select id="start-trump">
          ${opt('random', 'A random suit', r.startingTrump)}${opt('none', 'No trumps', r.startingTrump)}
          ${['Clubs', 'Diamonds', 'Hearts', 'Spades'].map((s, i) => opt(i, s, r.startingTrump)).join('')}
        </select></div>
        <div class="field"><label for="rotting">4th place's card</label><select id="rotting">
          ${opt('optional', 'May rot: last place chooses', r.rotting)}${opt('forced', 'Always rots', r.rotting)}
        </select></div>
        <div class="field"><label for="end-rule">The game ends</label><select id="end-rule">
          ${opt('targetScore', 'When someone reaches the target score', r.endCondition)}${opt('deckEmpty', 'When a player runs out of cards', r.endCondition)}${opt('marketEmpty', 'When the market deck runs out', r.endCondition)}
        </select></div>
        ${lengthFieldHtml(r)}
        <div class="field"><label for="buyties">Tied on points when buying</label><select id="buyties">
          ${opt('lower', 'Count as the lower place', r.buyTies)}${opt('higher', 'Count as the higher place', r.buyTies)}
        </select></div>
        <div class="field" id="rescue-row"${r.rotting === 'forced' ? '' : ' hidden'}><label for="rescue">When your last card rots, take</label><select id="rescue">
          ${opt('any', 'Any market card', r.rescueChoice)}${opt('lowest', 'The cheapest market card', r.rescueChoice)}
        </select></div>
        <div class="field"><label for="deck-size">Starting deck</label><select id="deck-size">
          ${[[1, 4], [1, 5], [1, 6], [1, 7], [1, 8], [2, 8], [2, 10], [2, 12]]
            .map(([d, n]) => opt(`${d}-${n}`, `${n} cards each (2 to ${1 + n / d}${d === 2 ? ', two of each' : ''}), market of ${52 * d - 4 * n}${d === 2 ? ', 2 decks' : ''}`, `${r.decks ?? 1}-${r.startingDeckSize}`))
            .join('')}
        </select></div>
        <div class="field"><label for="follow-rule">Following suit</label><select id="follow-rule">
          ${opt('never', 'Never required', r.mustFollowSuit ? 'always' : r.followFrom > 0 ? String(r.followFrom) : 'never')}
          ${[5, 10, 15, 20].map((n) => opt(String(n), `Required once anyone has ${n} points`, r.mustFollowSuit ? 'always' : String(r.followFrom))).join('')}
          ${opt('always', 'Always required', r.mustFollowSuit ? 'always' : '')}
        </select></div>
        <label class="check"><input type="checkbox" id="trumps-void"${r.trumpsNeedVoid ? ' checked' : ''}><span>Trumps only win if you had none of the suit led</span></label>
      </div>`}
      ${
        RELEASE
          ? ''
          : `<div class="box">
        <h2>Table</h2>
        <div class="field"><label for="speed">Computer speed</label><select id="speed">${Object.entries(SPEEDS).map(([k, v]) => opt(k, v.label, prefs.table.speed)).join('')}</select></div>
        <label class="check"><input type="checkbox" id="pause"${prefs.table.pauseAfterDay ? ' checked' : ''}><span>Pause after each day until I press Next day</span></label>
        <label class="check"><input type="checkbox" id="open-hands"${prefs.table.openHands ? ' checked' : ''}><span>Show everyone's hands (for studying the game, not for a fair game)</span></label>
        <div class="field"><label for="seed">Deal number (optional)</label><input type="text" id="seed" maxlength="24" placeholder="Random" inputmode="text"><span class="help">The same deal number and settings give the same deal, so you can replay a game.</span></div>
      </div>`
      }
      ${onlineBoxHtml()}
      <div class="startbar">
        <button type="submit" class="btn primary" id="start">Start a new game</button>
        ${saved ? '<button type="button" class="btn" data-act="resume">Resume your game</button>' : ''}
        <button type="button" class="btn ghost" data-act="rules">How to play</button>
      </div>
    </form>
  </div>`;
  window.scrollTo(0, 0);

  const form = document.getElementById('setup-form');
  const spectate = /** @type {HTMLInputElement | null} */ (document.getElementById('spectate'));
  const syncSeats = () => {
    form.querySelectorAll('.opp').forEach((row) => {
      const i = Number(row.getAttribute('data-opp'));
      row.toggleAttribute('hidden', i === 3 && !spectate.checked);
      row.querySelector('label').textContent = `Seat ${i + (spectate.checked ? 1 : 2)}`;
    });
  };
  spectate?.addEventListener('change', syncSeats);
  const rotting = /** @type {HTMLSelectElement | null} */ (document.getElementById('rotting'));
  const endRule = /** @type {HTMLSelectElement | null} */ (document.getElementById('end-rule'));
  const syncRules = (changed) => {
    if (!rotting || !endRule) return;
    // Nobody can run out of cards when rotting is optional, so that ending needs forced rotting.
    if (rotting.value === 'optional' && endRule.value === 'deckEmpty') {
      if (changed === 'end') rotting.value = 'forced';
      else endRule.value = 'targetScore';
    }
    document.getElementById('length-row').toggleAttribute('hidden', endRule.value !== 'targetScore');
    document.getElementById('rescue-row').toggleAttribute('hidden', rotting.value !== 'forced');
  };
  rotting?.addEventListener('change', () => syncRules('rot'));
  endRule?.addEventListener('change', () => syncRules('end'));
  document.getElementById('join-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void joinTable();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    readForm();
    startGame(readSeed());
  });
}

/** Scroll the start screen to one of its parts. */
function showPart(id) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.getElementById(id)?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
}

function lengthFieldHtml(r) {
  const opts = ['short', 'medium', 'long']
    .map((k) => `<option value="${k}"${r.gameLength === k ? ' selected' : ''}>${capital(k)}: first to ${TARGET_SCORES[k]} points (about ${{ short: 20, medium: 33, long: 45 }[k]} days)</option>`)
    .join('');
  return `<div class="field" id="length-row"${r.endCondition === 'targetScore' ? '' : ' hidden'}><label for="game-length">Game length</label><select id="game-length">${opts}</select></div>`;
}

const val = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id)).value;
const checked = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id)).checked;

function readForm() {
  if (RELEASE) {
    prefs = {
      ...prefs,
      yourName: val('you-name').trim().slice(0, 20),
      levels: [0, 1, 2, 3].map((i) => val(`opp-${i}`)),
      rules: normalizeRules({ ...DEFAULT_RULES, gameLength: /** @type {any} */ (val('game-length')) }),
      table: { speed: /** @type {any} */ (val('speed')), pauseAfterDay: checked('pause'), openHands: false },
    };
    saveJson(PREFS_KEY, prefs);
    return;
  }
  const trump = val('start-trump');
  prefs = {
    ...prefs,
    yourName: val('you-name').trim().slice(0, 20),
    spectate: checked('spectate'),
    levels: [0, 1, 2, 3].map((i) => val(`opp-${i}`)),
    rules: normalizeRules({
      ...prefs.rules,
      suitPowers: /** @type {any} */ (val('suit-powers')),
      startingTrump: trump === 'random' || trump === 'none' ? trump : Number(trump),
      rescueChoice: /** @type {any} */ (val('rescue')),
      buyTies: /** @type {any} */ (val('buyties')),
      rotting: /** @type {any} */ (val('rotting')),
      gameLength: /** @type {any} */ (val('game-length')),
      endCondition: /** @type {any} */ (val('end-rule')),
      decks: /** @type {any} */ (Number(val('deck-size').split('-')[0])),
      startingDeckSize: Number(val('deck-size').split('-')[1]),
      mustFollowSuit: val('follow-rule') === 'always',
      followFrom: ['always', 'never'].includes(val('follow-rule')) ? 0 : Number(val('follow-rule')),
      trumpsNeedVoid: checked('trumps-void'),
    }),
    table: { speed: /** @type {any} */ (val('speed')), pauseAfterDay: checked('pause'), openHands: checked('open-hands') },
  };
  saveJson(PREFS_KEY, prefs);
}

function readSeed() {
  if (RELEASE) return randomSeed();
  const raw = val('seed').trim();
  if (!raw) return randomSeed();
  return /^\d{1,10}$/.test(raw) && Number(raw) <= 4294967295 ? Number(raw) : raw;
}

// ------------------------------------------------------------------ online tables

function onlineBoxHtml() {
  const off = onlineAvailable !== 'yes';
  const note =
    onlineAvailable === 'checking'
      ? 'Checking whether online play works here…'
      : onlineAvailable === 'no'
        ? DIRECT
          ? 'Online play couldn’t start in this browser: it needs a connection to the internet and a browser that allows direct connections (any recent Chrome, Edge, Firefox or Safari).'
          : `Online play isn’t available in this window. Everyone at the table needs to be signed in to Claude and to have been invited to this app by name: opening it from a public link isn’t enough.${WEBSITE ? ' Or play on the Tulip Mania website, where friends join with just the table code:' : ''}`
        : 'Each of you plays on your own device. Computer players take any empty seats, and stand in for a friend who drops out until they come back.';
  return `<div class="box online" id="online-box">
    <h2>Play with friends online</h2>
    <div class="onlinegrid">
      <div>
        <p style="margin:0 0 10px">Host a table and send your friends its code. Up to three friends can join you.</p>
        <button type="button" class="btn" data-act="host"${off ? ' disabled' : ''}>Host a table</button>
      </div>
      <div class="field" style="margin:0">
        <label for="join-code">Join a friend’s table</label>
        <div class="joinrow"><input type="text" id="join-code" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Code, like K7QX2" value="${esc(prefs.lastCode ?? '')}"${off ? ' disabled' : ''}><button type="button" class="btn" data-act="join"${off ? ' disabled' : ''}>Join</button></div>
      </div>
    </div>
    <p class="help" id="online-note" role="status">${esc(note)}${onlineAvailable === 'no' && !DIRECT && WEBSITE ? ` <a href="${WEBSITE}" target="_blank" rel="noopener">${esc(WEBSITE)}</a>` : ''}</p>
  </div>`;
}

function refreshOnlineBox() {
  const box = document.getElementById('online-box');
  if (!box || screen !== 'home') return;
  const code = /** @type {HTMLInputElement} */ (document.getElementById('join-code'))?.value;
  box.outerHTML = onlineBoxHtml();
  const input = /** @type {HTMLInputElement} */ (document.getElementById('join-code'));
  if (code !== undefined) input.value = code;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void joinTable();
    }
  });
}

getRoom().then((room) => {
  onlineAvailable = room ? 'yes' : 'no';
  refreshOnlineBox();
});

function setOnlineNote(text) {
  const note = document.getElementById('online-note');
  if (note) note.textContent = text;
}

function onlineFailure(e) {
  if (e instanceof OnlineError && e.code === 'unavailable') {
    onlineAvailable = 'no';
    refreshOnlineBox();
    return;
  }
  console.error(e);
  setOnlineNote(e instanceof OnlineError ? e.message : 'Something went wrong while connecting. Try again.');
}

async function closeTable() {
  const t = table;
  table = null;
  shownGameId = null;
  await t?.close();
}

async function hostTable() {
  readForm();
  setOnlineNote('Opening a table…');
  try {
    await closeTable();
    const botNames = pickBotNames(4, createRng(`names-${randomSeed()}`));
    table = await HostTable.open({ name: prefs.yourName || 'Host', botNames, levels: prefs.levels, onChange: onTableChange });
    renderLobby();
  } catch (e) {
    onlineFailure(e);
  }
}

async function joinTable() {
  readForm();
  const code = normalizeCode(val('join-code'));
  if (!code) {
    setOnlineNote('A table code is 5 letters and numbers, like K7QX2.');
    return;
  }
  prefs.lastCode = code;
  saveJson(PREFS_KEY, prefs);
  setOnlineNote('Joining…');
  try {
    await closeTable();
    table = await GuestTable.join({ code, name: prefs.yourName || 'Friend', onChange: onTableChange });
    renderLobby();
  } catch (e) {
    onlineFailure(e);
  }
}

/** Something changed at the online table. */
function onTableChange() {
  if (!table) return;
  if (table instanceof GuestTable) {
    if (table.status === 'game') {
      if (screen !== 'game' || ctl !== table) launchGuest();
      else {
        if (table.gameId !== shownGameId) {
          // The host started another game at this table.
          shownGameId = table.gameId;
          closeDialog();
        }
        renderGame();
      }
      return;
    }
    if (screen === 'lobby') renderLobby();
    return;
  }
  if (screen === 'lobby') renderLobby();
  else if (screen === 'game') renderGame();
}

function seatListHtml(seats, you, editable) {
  return `<ol class="seatlist">${seats
    .map((s, i) => {
      const who =
        i === you
          ? 'You'
          : s.kind === 'human'
            ? 'Host'
            : s.kind === 'remote'
              ? 'Friend'
              : editable
                ? `<select data-level-seat="${i}" aria-label="Computer level for seat ${i + 1}">${Object.entries(BOT_LEVELS)
                    .map(([k, v]) => `<option value="${k}"${s.level === k ? ' selected' : ''}>${esc(v.label)} computer</option>`)
                    .join('')}</select>`
                : `${esc(BOT_LEVELS[s.level]?.label ?? 'Normal')} computer`;
      return `<li><span class="av" style="--hue:${[352, 205, 42, 140][i]}">${esc((s.name || '?').charAt(0).toUpperCase())}</span><b>${esc(s.name)}</b><span class="tag">${who}</span></li>`;
    })
    .join('')}</ol>`;
}

function renderLobby() {
  if (!table) return renderHome();
  if (screen !== 'lobby') {
    screen = 'lobby';
    app.innerHTML = `<div class="lobbypage"><div class="box lobby" id="lobby"></div></div>`;
    window.scrollTo(0, 0);
  }
  const offline = table.connected() ? '' : '<p class="error">Not connected right now. Reconnecting…</p>';
  const problem = table.lastError ? `<p class="error">${esc(table.lastError)}</p>` : '';
  let html;
  if (table instanceof HostTable) {
    const friends = table.seats.filter((s) => s.kind === 'remote').length;
    html = `<h2>Your table</h2>
      <p>Send this code to your friends. They open Tulip Mania, choose <b>Join a friend’s table</b> and type it in.</p>
      <div class="codebox"><span class="code" aria-label="Table code">${esc(table.code.split('').join(' '))}</span><button class="btn ghost" data-act="copycode">Copy</button></div>
      <p class="muted" id="copy-note" aria-live="polite"></p>
      ${seatListHtml(table.seats, 0, true)}
      <p class="muted">${friends === 0 ? 'Waiting for friends to join. ' : ''}Seats nobody takes are played by the computer.${table.waitingGuests ? ' The table is full: more friends can only watch the ledger after a seat frees up.' : ''}</p>
      ${offline}${problem}
      <div class="row"><button class="btn primary" data-act="lobby-start">${friends ? 'Start the game' : 'Start without friends'}</button><button class="btn" data-act="lobby-leave">Close the table</button></div>`;
  } else {
    const status = table.status;
    const text = {
      searching: 'Looking for the table…',
      nohost: `No table with the code ${table.code} is open right now. Check the code with your friend. You can wait here: you’ll join as soon as it opens.`,
      full: 'That table is full, or its game started before you joined. If you were playing there, it gives you your seat back when you rejoin.',
      gone: 'The host’s device has left the table. Waiting for it to come back…',
      lobby: `You’re in. Waiting for ${table.hostName} to start the game.`,
      game: 'The game is starting…',
    }[status];
    html = `<h2>Table ${esc(table.code)}</h2>
      <p role="status">${esc(text)}</p>
      ${status === 'lobby' ? seatListHtml(table.seats, table.you, false) : ''}
      ${offline}${problem}
      <div class="row"><button class="btn" data-act="lobby-leave">Leave</button></div>`;
  }
  patch('lobby', html);
}

function startOnlineGame(seed) {
  if (!(table instanceof HostTable)) return;
  const setup = table.setup(seed, prefs.rules);
  launch({ setup, history: [], settings: { ...prefs.table, pauseAfterDay: false, openHands: false } });
}

async function resumeOnline(saved) {
  try {
    await closeTable();
    const setup = saved.setup;
    table = await HostTable.open({
      code: saved.online.code,
      name: setup.players[0]?.name ?? 'Host',
      botNames: [],
      levels: [],
      seats: saved.online.seats,
      onChange: onTableChange,
    });
    launch(saved, saved.online.gameId);
  } catch (e) {
    console.error(e);
    // Without the table, play on here: computers take the friends' seats.
    table = null;
    const setup = { ...saved.setup, players: saved.setup.players.map((p) => (p.kind === 'remote' ? { ...p, kind: 'bot', level: p.level ?? 'normal' } : p)) };
    launch({ ...saved, setup, online: undefined });
    showDialog('Playing on this device', `<p>The online table could not be reopened here, so computer players have taken your friends’ seats. Your game carries on from where it was.</p>`);
  }
}

function launchGuest() {
  if (!(table instanceof GuestTable)) return;
  ctl?.stop();
  ctl = table;
  shownGameId = table.gameId;
  errorText = '';
  lastAnnounced = 0;
  showGameShell();
}

function netbarHtml() {
  if (!table) return '';
  const parts = [`<span>Online table <b>${esc(table.code)}</b></span>`];
  if (!table.connected()) parts.push('<span class="warn">Not connected right now. Reconnecting…</span>');
  if (table instanceof GuestTable) {
    if (table.hostGone) parts.push(`<span class="warn">${esc(table.hostName)}’s device has left. The game carries on when it comes back.</span>`);
    if (table.lastError) parts.push(`<span class="warn">${esc(table.lastError)}</span>`);
  } else if (ctl && ctl !== table) {
    const away = [...ctl.away].map((i) => ctl.state.players[i].name);
    if (away.length) parts.push(`<span class="warn">${esc(away.join(' and '))} ${away.length === 1 ? 'has' : 'have'} left. A computer plays for ${away.length === 1 ? 'them' : 'each'} until they rejoin with the code.</span>`);
  }
  return `<div class="netbar" role="status">${parts.join('')}</div>`;
}

// ------------------------------------------------------------------ game screen

function startGame(seed) {
  const names = pickBotNames(4, createRng(`names-${seed}`));
  const setup = makeSetup({ seed, rules: prefs.rules, yourName: prefs.yourName, spectate: prefs.spectate, levels: prefs.levels, botNames: names });
  launch({ setup, history: [], settings: prefs.table });
}

function launch(save, gameId = undefined) {
  if (ctl && ctl !== table) ctl.stop();
  errorText = '';
  lastAnnounced = 0;
  const host = table instanceof HostTable ? table : null;
  try {
    const settings = { ...prefs.table, ...save.settings, ...(host ? { pauseAfterDay: false, openHands: false } : {}) };
    ctl = new GameController({ setup: save.setup, history: save.history, settings, onChange: host ? () => (renderGame(), host.publish()) : renderGame, onError: showError });
    if (host) {
      ctl.online = 'host';
      host.attach(ctl, gameId);
    }
  } catch (e) {
    saveJson(SAVE_KEY, null);
    ctl = null;
    void closeTable();
    renderHome();
    showDialog('Saved game could not be loaded', `<p>That saved game could not be rebuilt, so it has been cleared. (${esc(e.message)})</p>`);
    return;
  }
  showGameShell();
  ctl.start();
}

function showGameShell() {
  effects?.reset();
  screen = 'game';
  document.title = 'Tulip Mania';
  app.innerHTML = `<div class="shell">
    <header class="top" id="hdr"></header>
    <div class="game">
      <div class="main">
        <div id="netbar"></div>
        <div id="banner"></div>
        <div class="table" id="table"></div>
        <div class="dock" id="dock" aria-live="off"></div>
      </div>
      <aside class="side">
        <div class="panel" id="market" aria-label="Bulb market"></div>
        <div class="ledger" id="ledger" tabindex="0" aria-label="Ledger of the game"></div>
      </aside>
    </div></div>`;
  window.scrollTo(0, 0);
  renderGame();
}

/** Replace an element's content only when it changed, so focus and hover survive. */
function patch(id, html) {
  const el = /** @type {any} */ (document.getElementById(id));
  if (el && el.__html !== html) {
    el.innerHTML = html;
    el.__html = html;
    return true;
  }
  return false;
}

function renderGame() {
  if (!ctl || screen !== 'game') return;
  effects?.before();
  setRenderTrump(ctl.visibleState.trump);
  patch('hdr', headerHtml(ctl, !prefs.effects.sound));
  patch('netbar', netbarHtml());
  const flashing = ctl.trumpFlashUntil > Date.now();
  // Shown for a few seconds, and until the first card of the day it applies to is played.
  const log = ctl.visibleState.log ?? [];
  const at = log.findLastIndex((e) => e?.type === 'followStart');
  const following = (ctl.followFlashUntil ?? 0) > Date.now() || (at >= 0 && !log.slice(at).some((e) => e?.type === 'play'));
  patch('banner', (following ? followBannerHtml() : '') + (flashing ? trumpBannerHtml(ctl) : ''));
  const seats = [0, 1, 2, 3].filter((seat) => seat !== ctl.you);
  document.getElementById('table').classList.toggle('with-you', ctl.you !== null);
  patch('table', seats.map((seat) => seatHtml(ctl, seat)).join('') + `<div class="trickzone">${trickHtml(ctl)}</div>`);
  patch('dock', dockHtml(ctl, errorText));
  patch('market', marketHtml(ctl));
  const ledger = document.getElementById('ledger');
  const nearBottom = ledger.scrollHeight - ledger.scrollTop - ledger.clientHeight < 80;
  if (patch('ledger', ledgerHtml(ctl)) && nearBottom) ledger.scrollTop = ledger.scrollHeight;
  announce();
  persist();
  if (ctl.online === 'guest' && ctl.lastError) errorText = '';
  if (ctl.isOver && !ctl.resultsShown) {
    ctl.resultsShown = true;
    setTimeout(showResults, effects?.moves ? 2600 : 900);
  }
}

function followBannerHtml() {
  const pts = ctl.visibleState.rules.followFrom;
  return `<div class="trumpnews follownews" role="status"><b>${esc(`Someone has ${pts} points: you must now follow suit`)}</b></div>`;
}

function trumpBannerHtml(c) {
  const t = c.state.trump;
  const words = t === null ? 'No trumps now' : `${capital(SUIT_NAMES[t])} are now trumps`;
  return `<div class="trumpnews" role="status"><span class="tmark s${t}${t !== null && (t === 1 || t === 2) ? ' red' : ''}" aria-hidden="true">${t === null ? '–' : SUIT_SYMBOLS[t]}</span><b>${esc(words)}</b></div>`;
}

/** Read new ledger lines aloud for screen readers. */
function announce() {
  const log = ctl.state.log;
  const fresh = log.slice(lastAnnounced);
  // A game that has just been loaded has a history already: only new events are heard and seen.
  const loaded = lastAnnounced === 0 && log.some((e) => e?.type === 'play');
  lastAnnounced = log.length;
  effects?.after(loaded ? [] : fresh, ctl);
  const s = ctl.visibleState;
  const lines = fresh.map((e) => describeEvent(e, s, ctl.you)?.text).filter(Boolean);
  if (lines.length) live.textContent = lines.slice(-4).join(' ');
}

function showError(e) {
  console.error(e);
  const b = document.getElementById('banner');
  if (b) {
    b.innerHTML = `<div class="banner" role="alert"><b>Something went wrong.</b> ${esc(e.message)}. <button class="btn" data-act="copyrecord">Copy game record</button> <button class="btn" data-act="newgame">New game</button></div>`;
  }
}

// ------------------------------------------------------------------ dialogs

function showDialog(title, body, { wide = false } = {}) {
  closeDialog();
  dialogRoot.innerHTML = `<dialog id="dlg" aria-labelledby="dlg-title"${wide ? ' style="width:min(860px,calc(100% - 24px))"' : ''}>
    <div class="dlg-head"><h2 id="dlg-title">${esc(title)}</h2><button class="btn ghost" data-act="close" aria-label="Close">Close</button></div>
    <div class="dlg-body">${body}</div></dialog>`;
  const d = /** @type {HTMLDialogElement} */ (document.getElementById('dlg'));
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => {
    if (e.target === d) d.close();
  });
  d.showModal();
}

function closeDialog() {
  const d = /** @type {HTMLDialogElement | null} */ (document.getElementById('dlg'));
  if (d) {
    d.removeAttribute('id');
    if (d.open) d.close();
    d.remove();
  }
}

function showRules() {
  const rules = ctl && screen === 'game' ? ctl.state.rules : normalizeRules(prefs.rules);
  showDialog('How to play', rulesHtml(rules), { wide: true });
}

function showResults() {
  if (!ctl?.isOver) return;
  const { head, body } = resultsHtml(ctl);
  showDialog(head, body);
}

function showMenu() {
  if (ctl.online === 'guest') {
    showDialog(
      'Menu',
      `<p>You’re playing at ${esc(ctl.hostName)}’s table (code ${esc(table.code)}). ${esc(ctl.hostName)}’s device runs the game and sets the pace.</p>
      <div class="row">${RELEASE ? '' : '<button class="btn" data-act="effects">Sound and movement</button>'}<button class="btn" data-act="newgame">Leave the table</button></div>`,
    );
    return;
  }
  const t = ctl.settings;
  const host = ctl.online === 'host';
  const opt = (k, v) => `<option value="${k}"${t.speed === k ? ' selected' : ''}>${v.label}</option>`;
  showDialog(
    'Menu',
    `<div class="field"><label for="m-speed">Computer speed</label><select id="m-speed">${Object.entries(SPEEDS).map(([k, v]) => opt(k, v)).join('')}</select></div>
    ${host ? '' : `<label class="check"><input type="checkbox" id="m-pause"${t.pauseAfterDay ? ' checked' : ''}><span>Pause after each day until I press Next day</span></label>`}
    ${RELEASE || host ? '' : `<label class="check"><input type="checkbox" id="m-open"${t.openHands ? ' checked' : ''}><span>Show everyone's hands</span></label>`}
    ${RELEASE ? '' : '<button class="btn" data-act="effects">Sound and movement</button>'}
    <p class="muted">${host ? `You’re hosting table ${esc(table.code)}. Your device runs the game, so keep this window open; if it closes, Resume your game on the main screen and your friends can rejoin with the same code. ` : ''}${RELEASE ? '' : `Deal number ${esc(ctl.setup.seed)}. `}Your game is saved in this browser as you play.</p>
    <div class="row">
      ${host ? '<button class="btn" data-act="again">New game at this table</button>' : '<button class="btn" data-act="restart">Replay this deal</button>'}
      <button class="btn" data-act="newgame">${host ? 'Close the table' : 'New game'}</button>
      ${RELEASE ? '' : '<button class="btn ghost" data-act="copyrecord">Copy game record</button>'}
    </div>
    <p class="muted" id="copy-note" aria-live="polite"></p>`,
  );
  const onTable = () => {
    const pause = document.getElementById('m-pause') ? checked('m-pause') : false;
    const open = document.getElementById('m-open') ? checked('m-open') : false;
    const tableSettings = { speed: /** @type {any} */ (val('m-speed')), pauseAfterDay: pause, openHands: RELEASE ? false : open };
    if (!host) prefs.table = tableSettings;
    else prefs.table = { ...prefs.table, speed: tableSettings.speed };
    ctl.updateSettings(tableSettings);
  };
  ['m-speed', 'm-pause', 'm-open'].forEach((id) => document.getElementById(id)?.addEventListener('change', onTable));
}

/** The settings for sound and movement, with a switch and a sample for each sound. */
function showEffects() {
  const e = prefs.effects;
  const rows = Object.entries(SOUNDS)
    .map(
      ([id, s]) => `<li><label class="check"><input type="checkbox" id="snd-${id}" data-sound="${id}"${(e.sounds[id] ?? s.on) ? ' checked' : ''}><span><b>${esc(s.label)}</b><small>${esc(s.hint)}</small></span></label><button type="button" class="btn ghost" data-act="hear" data-sound="${id}" aria-label="Hear: ${esc(s.label)}">Hear it</button></li>`,
    )
    .join('');
  showDialog(
    'Sound and movement',
    `<label class="check"><input type="checkbox" id="fx-sound"${e.sound ? ' checked' : ''}><span>Sound</span></label>
    <div class="field"><label for="fx-volume">Volume</label><input type="range" id="fx-volume" min="0" max="100" step="5" value="${e.volume}"></div>
    <label class="check"><input type="checkbox" id="fx-motion"${e.motion ? ' checked' : ''}><span>Moving cards, petals and coins</span></label>
    <h3>Choose your sounds</h3>
    <ul class="soundlist" id="soundlist"${e.sound ? '' : ' data-off'}>${rows}</ul>`,
  );
  const body = document.querySelector('#dlg .dlg-body');
  body.addEventListener('input', () => {
    /** @type {Record<string, boolean>} */
    const sounds = {};
    for (const id of Object.keys(SOUNDS)) sounds[id] = checked(`snd-${id}`);
    prefs.effects = normalizeEffects({ sound: checked('fx-sound'), volume: Number(val('fx-volume')), motion: checked('fx-motion'), sounds });
    document.getElementById('soundlist').toggleAttribute('data-off', !prefs.effects.sound);
    effectsChanged();
  });
}

function effectsChanged() {
  saveJson(PREFS_KEY, prefs);
  if (ctl && screen === 'game') patch('hdr', headerHtml(ctl, !prefs.effects.sound));
}

function showPile(seat) {
  const p = ctl.visibleState.players[seat];
  showDialog(seat === ctl.you ? 'Your cards' : `${p.name}'s cards`, pileHtml(ctl, seat));
}

async function copyRecord() {
  if (!ctl) return;
  const record = { app: 'Tulip Mania', ...ctl.save(), summary: ctl.isOver ? resultSummary(ctl.state) : undefined };
  const text = JSON.stringify(record);
  const note = document.getElementById('copy-note');
  try {
    await navigator.clipboard.writeText(text);
    if (note) note.textContent = 'Copied. Paste it into a message to share or report this game.';
  } catch {
    showDialog('Game record', `<p>Copy this text to share or report the game.</p><textarea id="record-text" rows="8" style="width:100%;font:13px monospace;background:var(--ground-2);color:var(--ink);border-radius:10px;padding:8px" readonly>${esc(text)}</textarea>`);
    const ta = /** @type {HTMLTextAreaElement} */ (document.getElementById('record-text'));
    ta.focus();
    ta.select();
  }
}

// ------------------------------------------------------------------ input

if (effects) ['pointerdown', 'keydown', 'click'].forEach((type) => document.addEventListener(type, unlock, true));

document.addEventListener('click', (e) => {
  const el = /** @type {HTMLElement} */ (e.target).closest('[data-act]');
  if (!el || el.hasAttribute('disabled')) return;
  const act = el.getAttribute('data-act');
  const card = Number(el.getAttribute('data-card'));
  const you = ctl?.you;
  const send = (action) => {
    const msg = ctl.act(action);
    errorText = msg ?? '';
    renderGame();
  };
  switch (act) {
    case 'play':
      return send({ type: 'play', player: you, card });
    case 'buy':
      return send({ type: 'buy', player: you, card });
    case 'recall':
      return send({ type: 'recall', player: you, card });
    case 'recall-none':
      return send({ type: 'recall', player: you, card: null });
    case 'rot-yes':
      return send({ type: 'rot', player: you, rot: true });
    case 'rot-no':
      return send({ type: 'rot', player: you, rot: false });
    case 'trump':
      return send({ type: 'chooseTrump', player: you, suit: Number(el.getAttribute('data-suit')) });
    case 'continue':
      return ctl?.continue();
    case 'effects':
      return showEffects();
    case 'hear':
      return makeSound(el.getAttribute('data-sound'), prefs.effects.volume || DEFAULT_EFFECTS.volume, 3);
    case 'mute':
      prefs.effects = { ...prefs.effects, sound: !prefs.effects.sound };
      return effectsChanged();
    case 'to-online':
      return showPart('online-box');
    case 'to-settings':
      return showPart('setup-form');
    case 'rules':
      return showRules();
    case 'menu':
      return showMenu();
    case 'pile':
      return showPile(Number(el.getAttribute('data-seat')));
    case 'results':
      return showResults();
    case 'close':
      return closeDialog();
    case 'resume': {
      const saved = loadJson(SAVE_KEY, null);
      if (saved?.online) void resumeOnline(saved);
      else if (saved) launch(saved);
      return;
    }
    case 'again':
      closeDialog();
      if (table instanceof HostTable) return startOnlineGame(randomSeed());
      return startGame(randomSeed());
    case 'host':
      return void hostTable();
    case 'join':
      return void joinTable();
    case 'lobby-start':
      return startOnlineGame(randomSeed());
    case 'lobby-leave':
      void closeTable();
      return renderHome();
    case 'copycode':
      if (table) {
        navigator.clipboard?.writeText(table.code).then(
          () => {
            const note = document.getElementById('copy-note');
            if (note) note.textContent = 'Copied.';
          },
          () => {},
        );
      }
      return;
    case 'restart':
      closeDialog();
      return launch({ setup: ctl.setup, history: [], settings: ctl.settings });
    case 'newgame':
      closeDialog();
      ctl?.stop();
      if (table) {
        // Leaving or closing the table also ends the game here.
        if (table instanceof HostTable) saveJson(SAVE_KEY, null);
        void closeTable();
      }
      ctl = null;
      return renderHome();
    case 'copyrecord':
      return void copyRecord();
    default:
  }
});

document.addEventListener('change', (e) => {
  const el = /** @type {HTMLElement} */ (e.target);
  if (el.matches?.('[data-level-seat]') && table instanceof HostTable) {
    const seat = Number(el.getAttribute('data-level-seat'));
    const level = /** @type {HTMLSelectElement} */ (el).value;
    table.setLevel(seat, level);
    if (seat >= 1 && seat <= 3) {
      prefs.levels[seat - 1] = level;
      saveJson(PREFS_KEY, prefs);
    }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && ctl && screen === 'game' && ctl.held !== null && document.activeElement === document.body && !document.getElementById('dlg')) {
    e.preventDefault();
    ctl.continue();
  }
});

// ------------------------------------------------------------------ boot

function start(data) {
  if (data?.prefs) prefs = data.prefs;
  if (data?.screen === 'game' && data.save && !data.save.online) {
    launch(data.save);
    return;
  }
  renderHome();
}

const hot = /** @type {any} */ (window).claude?.hot;
if (hot?.ready) hot.ready(start);
else start(hot?.data ?? {});

