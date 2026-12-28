// Draws the website's icons and link preview (web/img/) from the game's own
// art. Needs Playwright: node tools/web-art.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { heroSvg, tulipSvg } from '../js/ui/view.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = fileURLToPath(new URL('../web/img/', import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage();

async function shot(width, height, html, options) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Alegreya+Sans:wght@400;700&family=IM+Fell+English+SC&display=swap"><style>*{margin:0;box-sizing:border-box}body{width:${width}px;height:${height}px;overflow:hidden}</style>${html}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await page.screenshot(options);
}

for (const size of [192, 512]) {
  // The tulip stays inside the middle 80%, which every phone's icon shape shows.
  await shot(size, size, `<svg viewBox="0 0 100 100" width="${size}" height="${size}" style="display:block"><rect width="100" height="100" fill="#10275f"/><g transform="translate(50 39) scale(.6)">${tulipSvg({ flame: true })}</g></svg>`, { path: `${out}icon-${size}.png` });
}
await shot(
  1200,
  630,
  `<style>.field{position:absolute;inset:0;width:100%;height:100%}body{background:linear-gradient(#0b1d4a,#2c4f9e 70%)}h1{position:absolute;left:70px;top:56px;font:400 124px/1 'IM Fell English SC',serif;color:#fff}p{position:absolute;left:76px;top:190px;font:700 40px/1.25 'Alegreya Sans',sans-serif;color:#f5c542}</style>${heroSvg()}<h1>Tulip Mania</h1><p>A card game for four speculators</p>`,
  { path: `${out}preview.jpg`, type: 'jpeg', quality: 86 },
);
await browser.close();
