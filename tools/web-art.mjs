// Draws the website's icons and link preview (web/img/) from the game's own
// art. Needs Playwright: node tools/web-art.mjs
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cardOf } from '../js/engine/cards.js';
import { cardHtml, tulipSvg } from '../js/ui/view.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = fileURLToPath(new URL('../web/img/', import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage();

async function shot(width, height, html, options) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Alegreya+Sans:wght@400;700&family=IM+Fell+English+SC&display=swap"><style>*{margin:0;box-sizing:border-box}body{width:${width}px;height:${height}px;overflow:hidden}</style><body class="look-book">${html}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await page.screenshot(options);
}

for (const size of [192, 512]) {
  // The tulip stays inside the middle 80%, which every phone's icon shape shows.
  await shot(size, size, `<svg viewBox="0 0 100 100" width="${size}" height="${size}" style="display:block"><rect width="100" height="100" fill="#24493d"/><g transform="translate(50 39) scale(.6)">${tulipSvg({ flame: true })}</g></svg>`, { path: `${out}icon-${size}.png` });
}
const root = new URL('../', import.meta.url);
const inline = (path) => `data:image/webp;base64,${readFileSync(new URL(path, root), 'base64')}`;
const cards = [[3, 13], [2, 14], [1, 12], [0, 11]].map(([suit, rank]) => cardHtml(cardOf(suit, rank), { trump: null })).join('');
const words = `<div class="words"><h1>Tulip Mania</h1><p>A card game for four speculators</p><div class="fan">${cards.replace(/art\/cards\/\w+\.webp/g, inline)}</div></div>`;
await shot(
  1200,
  630,
  `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Alegreya:wght@800&display=swap"><style>${readFileSync(new URL('css/app.css', root), 'utf8')}
  body{display:grid;grid-template-columns:480px 1fr;background:radial-gradient(#3a735f,#15302a)}.art{background:url(${inline('art/painting.webp')}) 50% 22%/cover}.words{align-self:center;text-align:center}
  h1{font:400 112px/1 'IM Fell English SC',serif;color:#fff}p{margin:10px 0 44px;font:700 38px/1.25 'Alegreya Sans',sans-serif;color:#f5c542}.fan{margin:0;padding:0}.fan .card{--cw:142px}</style><div class="art"></div>${words}`,
  { path: `${out}preview.jpg`, type: 'jpeg', quality: 86 },
);
await browser.close();
