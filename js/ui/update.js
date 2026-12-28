// Picks up new releases by itself (website only). An installed app is often
// brought back from memory without loading anything, so this looks when the
// page opens, when it is returned to and when a game is left. It only ever
// reloads when nothing is going on: never in a game, at an online table or
// while something is typed.
//
// There is no version number to keep up: GitHub Pages stamps every file with
// the time of its release, give or take a few seconds.

const KEY = 'tulip-mania/release-stamp'; // the release this device last loaded in full
const SAME_MS = 20000; // stamps this close together belong to one release
const stamp = (response) => Date.parse(response.headers.get('last-modified') ?? '') || 0;

let busy = false;

/** Fetch every file the page uses again, past the browser's copies. False if any isn't from the release yet. */
async function freshen(release) {
  const files = new Set(
    performance
      .getEntriesByType('resource')
      .map((e) => e.name.split('#')[0])
      .filter((u) => u.startsWith(`${location.origin}/`)),
  );
  files.add(location.href.split(/[?#]/)[0]);
  const stamps = await Promise.all(
    [...files].map(async (u) => {
      const r = await fetch(u, { cache: 'reload' });
      await r.arrayBuffer(); // read to the end, so that the browser keeps it
      return r.status === 404 ? release : r.ok ? stamp(r) : 0;
    }),
  );
  return stamps.every((at) => at >= release - SAME_MS);
}

/** Nothing typed, chosen or open on the page that a reload would lose. */
export function untouched(doc = document) {
  if (doc.querySelector('dialog[open]') || doc.activeElement?.matches('input, textarea, select')) return false;
  return (
    [...doc.querySelectorAll('input')].every((i) => (i.type === 'checkbox' || i.type === 'radio' ? i.checked === i.defaultChecked : i.value === i.defaultValue)) &&
    [...doc.querySelectorAll('select')].every((x) => x.value === ([...x.options].find((o) => o.defaultSelected) ?? x.options[0])?.value)
  );
}

async function check(idle) {
  if (busy || !idle()) return;
  busy = true;
  try {
    const page = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store' });
    const release = page.ok ? stamp(page) : 0;
    if (!release) return;
    // The first time, go by the page itself: a new visitor has just loaded everything.
    const saved = Number(localStorage.getItem(KEY));
    const have = saved || Date.parse(document.lastModified);
    if (release <= have + SAME_MS) {
      if (!saved) localStorage.setItem(KEY, String(release));
      return;
    }
    if (!(await freshen(release)) || !idle()) return; // try again next time
    localStorage.setItem(KEY, String(release));
    if (Number(localStorage.getItem(KEY)) === release) location.reload(); // never twice for one release
  } catch {
    // Offline, or no storage: carry on with this version.
  } finally {
    busy = false;
  }
}

/** `idle()` says whether the page may reload now. Returns a function that looks for a release. */
export function watchUpdates(idle) {
  const look = () => void check(() => idle() && untouched());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') look();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) look();
  });
  look();
  return look;
}
