// "Install as an app" (website only). Chrome and Edge have their own install
// prompt, which the page has to catch early and keep; everywhere else the
// button shows the steps for that phone or computer.

const STEPS = {
  iphone: ['iPhone or iPad', ['Open this page in <b>Safari</b>.', 'Tap <b>Share</b> (a square with an arrow pointing up). If you can’t see it, tap the <b>three dots</b> by the address first.', 'Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.']],
  android: ['Android', ['Open this page in <b>Chrome</b>.', 'Tap the <b>three dots</b> at the top right.', 'Tap <b>Add to Home screen</b>, then <b>Install</b>.']],
  mac: ['Mac', ['In <b>Safari</b>, open the <b>File</b> menu and choose <b>Add to Dock</b>.', 'In <b>Chrome</b> or <b>Edge</b>, click the install icon at the right of the address bar.']],
  computer: ['Windows and other computers', ['Open this page in <b>Chrome</b> or <b>Edge</b>.', 'Click the install icon at the right of the address bar, then <b>Install</b>.']],
};

/** @type {any} */
let prompt = null;
let done = false;

/** Which steps suit this device. iPads call themselves Macs, but only they have a touch screen. */
export function device({ userAgent: ua, maxTouchPoints: touch } = navigator) {
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return 'iphone';
  if (/Android/.test(ua)) return 'android';
  return /Macintosh/.test(ua) ? 'mac' : 'computer';
}

export const installed = () => done || /** @type {any} */ (navigator).standalone === true || matchMedia('(display-mode: standalone)').matches;

export function stepsHtml(mine = device()) {
  const list = (steps) => `<ol>${steps.map((t) => `<li>${t}</li>`).join('')}</ol>`;
  const others = Object.entries(STEPS)
    .filter(([k]) => k !== mine)
    .map(([, [name, steps]]) => `<details><summary>${name}</summary>${list(steps)}</details>`)
    .join('');
  return `<p>It gets its own icon and opens full screen, like any other app. There’s nothing to download from a store.</p>
    <h3>${STEPS[mine][0]}</h3>${list(STEPS[mine][1])}
    <p class="muted">On another device?</p>${others}`;
}

/** Show the browser's own prompt. False when it has none to show. */
export async function promptInstall() {
  if (!prompt) return false;
  const p = prompt;
  prompt = null; // each prompt works once
  await p.prompt();
  return true;
}

/** `onInstalled` runs when the button should go. */
export function watchInstall(onInstalled) {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    prompt = e;
  });
  window.addEventListener('appinstalled', () => {
    done = true;
    onInstalled();
  });
}
