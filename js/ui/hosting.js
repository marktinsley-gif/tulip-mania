// Online tables that outlast the page. The game itself is in the ordinary save
// (app.js); this keeps the table still waiting for friends, and remembers in
// the tab that it was at a table, so a reload there goes straight back.

import { HostTable } from '../net/table.js';

const DAY = 24 * 60 * 60 * 1000;
const TAB_KEY = 'tulip-mania/at-table';
const GIVE_UP_MS = 100000;
const TRY_AGAIN_MS = 3000;

/** A waiting table that is still worth offering: under a day old. */
export const openLobby = (lobby, now = Date.now()) => (lobby?.code && now - (lobby.savedAt ?? 0) < DAY ? lobby : null);

/** Remember what this tab is doing: 'host', 'guest' or null. */
export function markTab(role) {
  try {
    if (role) sessionStorage.setItem(TAB_KEY, role);
    else sessionStorage.removeItem(TAB_KEY);
  } catch {
    // Without it, the start screen still offers the table.
  }
}

export function tabRole() {
  try {
    return sessionStorage.getItem(TAB_KEY);
  } catch {
    return null;
  }
}

/**
 * Open a table again under its old code. When a page closes suddenly the
 * connection service can hold its code for about a minute, so this keeps
 * trying. Resolves to null once `cancelled()` is true.
 * @param {Parameters<typeof HostTable.open>[0]} options
 * @param {() => boolean} cancelled
 */
export async function reopen(options, cancelled, { giveUpMs = GIVE_UP_MS, tryAgainMs = TRY_AGAIN_MS } = {}) {
  const until = Date.now() + giveUpMs;
  while (!cancelled()) {
    try {
      const table = await HostTable.open(options);
      if (!cancelled()) return table;
      await table.close();
      return null;
    } catch (e) {
      if (cancelled()) return null;
      if (e?.code !== 'in_use' || Date.now() > until) throw e;
    }
    await new Promise((r) => setTimeout(r, tryAgainMs));
  }
  return null;
}
