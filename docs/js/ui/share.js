// Passing invitations and final scores on to friends: the phone's own share
// sheet where there is one, otherwise the clipboard.

import { normalizeCode } from '../net/wire.js';

/** The website's address: where shared scores send people. */
export const WEBSITE = 'https://marktinsley-gif.github.io/tulip-mania/';

/** The table code in an address, when it came from an invitation. */
export function invitedTo(href = location.href) {
  return normalizeCode(new URL(href).searchParams.get('table'));
}

/** Put a table's code in this page's address, so a reload comes back to the table, or take it out (null). */
export function markTable(code) {
  const url = new URL(location.href);
  if (url.searchParams.get('table') === code) return;
  if (code) url.searchParams.set('table', code);
  else url.searchParams.delete('table');
  try {
    history.replaceState(null, '', url);
  } catch {
    // Only a convenience: the code still works.
  }
}

export function inviteLink(code, href = location.href) {
  const url = new URL(href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('table', code);
  return url.href;
}

export const inviteText = (code, href) =>
  `Come and play Tulip Mania with me. This link takes you straight to my table: ${inviteLink(code, href)}\n\nIf it asks for a table code, it’s ${code}.`;

/** Whether this device offers a share sheet. */
export const canShare = () => typeof navigator.share === 'function';

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Open the share sheet, with a picture where the device takes one.
 * Falls back to copying the text.
 * @param {string} text
 * @param {File | null} [file]
 * @returns {Promise<'shared' | 'copied' | 'cancelled' | 'failed'>}
 */
export async function share(text, file = null) {
  if (canShare()) {
    const withFile = file && navigator.canShare?.({ files: [file], text });
    try {
      await navigator.share(withFile ? { text, files: [file] } : { text });
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled';
    }
  }
  return (await copyText(text)) ? 'copied' : 'failed';
}
