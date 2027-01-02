// A count of games played, with nothing about who played them. When a game starts and when it ends, the device running
// it (the host's, for a table of friends) adds one to a few totals at GoatCounter, such as "tulip-mania/finished".
// Never sent: names, table codes, scores, the page's address or anything that tells one player from another.
const SITE = 'mauhhf'; // Mark's page: https://mauhhf.goatcounter.com. Empty: nothing is counted.
const GAME = 'tulip-mania';
const allowed = () => SITE && typeof location !== 'undefined' && location.hostname.endsWith('github.io') && !navigator.webdriver; // the real game, not a test of it

/** ns: every game counts, even a second one on the same device. */
const add = (what) => fetch(`https://${SITE}.goatcounter.com/count?${new URLSearchParams({ p: `${GAME}/${what}`, t: what.replaceAll('/', ': ').replaceAll('-', ' '), e: 'true', ns: 'true', rnd: Math.random().toString(36).slice(2, 8) })}`,
  { mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true, cache: 'no-store' }).catch(() => {}); // a lost count doesn't matter
const send = (list) => { if (allowed()) list.forEach((what, k) => setTimeout(() => add(what), k * 500)); };

/** A new game: how many people and computer players, and its length in words with hyphens, if it has one. */
export const countStart = (people, computers, length) => send(['started', people > 1 ? `players/${people}-people-online` : `players/alone-against-${computers}-computer${computers === 1 ? '' : 's'}`, ...(length ? [`length/${length}`] : [])]);
export const countEnd = () => send(['finished']);
