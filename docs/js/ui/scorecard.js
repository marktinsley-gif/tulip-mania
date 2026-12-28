// The final scores as something to send to friends: a short text and a picture.

import { CLOTH } from './palette.js';
import { tulipSvg } from './view.js';

/** What a finished game's scores say, without anything drawn. */
export function scoreLines(state) {
  const r = state.result;
  const name = (i) => state.players[i].name;
  const winners = r.winners.map(name);
  const best = state.players[r.winners[0]].score;
  const who = winners.length > 1 ? `${winners.slice(0, -1).join(', ')} and ${winners.at(-1)} shared the win` : `${winners[0]} won`;
  const points = (n) => `${n} point${n === 1 ? '' : 's'}`;
  return {
    head: `${who} with ${points(best)}`,
    days: `${r.tricks} day${r.tricks === 1 ? '' : 's'} of trading`,
    // Equal scores share a place.
    rows: r.ranking.map((i) => ({
      place: 1 + state.players.filter((p) => p.score > state.players[i].score).length,
      name: name(i),
      score: state.players[i].score,
      win: r.winners.includes(i),
    })),
  };
}

export function scoreText(state, link) {
  const s = scoreLines(state);
  return [`Tulip Mania: ${s.head}, after ${s.days}.`, '', ...s.rows.map((r) => `${r.place}. ${r.name}: ${r.score}`), '', `Play it here: ${link}`].join('\n');
}

const W = 1080;
const H = 1080;

/** Shorten text to a width, with an ellipsis. */
function fit(c, text, width) {
  if (c.measureText(text).width <= width) return text;
  const chars = [...text];
  while (chars.length && c.measureText(`${chars.join('')}…`).width > width) chars.pop();
  return `${chars.join('')}…`;
}

const loadImage = (src) =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

/** Draw the scores on a canvas. */
export async function drawScores(canvas, state) {
  const s = scoreLines(state);
  const title = "'IM Fell English SC', Georgia, serif";
  const body = "'Alegreya Sans', system-ui, sans-serif";
  try {
    await Promise.all([document.fonts.load(`80px ${title}`), document.fonts.load(`700 50px ${body}`), document.fonts.load(`400 40px ${body}`)]);
  } catch {
    // The fallback fonts do.
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-30 -52 60 140" width="300" height="700">${tulipSvg({ flame: true })}</svg>`;
  const tulip = await loadImage(`data:image/svg+xml,${encodeURIComponent(svg)}`);
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d');
  c.fillStyle = CLOTH.ground;
  c.fillRect(0, 0, W, H);
  c.strokeStyle = CLOTH.gold;
  c.lineWidth = 4;
  c.strokeRect(30, 30, W - 60, H - 60);
  if (tulip) {
    c.drawImage(tulip, 90, 74, 84, 196);
    c.drawImage(tulip, W - 174, 74, 84, 196);
  }
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.fillStyle = CLOTH.ink;
  c.font = `96px ${title}`;
  c.fillText('Tulip Mania', W / 2, 186);
  c.fillStyle = CLOTH.muted;
  c.font = `400 38px ${body}`;
  c.fillText(s.days, W / 2, 246);
  let size = 54;
  do c.font = `700 ${size}px ${body}`;
  while (c.measureText(s.head).width > W - 160 && --size > 32);
  c.fillStyle = CLOTH.gold;
  c.fillText(fit(c, s.head, W - 160), W / 2, 360);

  const top = Math.max(1, ...s.rows.map((r) => r.score));
  s.rows.forEach((r, n) => {
    const y = 420 + n * 134;
    c.fillStyle = CLOTH.panel;
    c.beginPath();
    c.roundRect(84, y, W - 168, 112, 20);
    c.fill();
    c.textAlign = 'left';
    c.fillStyle = r.win ? CLOTH.gold : CLOTH.muted;
    c.font = `700 50px ${body}`;
    c.fillText(String(r.place), 118, y + 62);
    c.fillStyle = CLOTH.ink;
    c.fillText(fit(c, r.name, 640), 180, y + 62);
    c.fillStyle = 'rgba(255,255,255,.12)';
    c.beginPath();
    c.roundRect(180, y + 80, 640, 12, 6);
    c.fill();
    if (r.score > 0) {
      c.fillStyle = r.win ? CLOTH.gold : CLOTH.tulip;
      c.beginPath();
      c.roundRect(180, y + 80, Math.max(12, (640 * r.score) / top), 12, 6);
      c.fill();
    }
    c.textAlign = 'right';
    c.fillStyle = r.win ? CLOTH.gold : CLOTH.ink;
    c.font = `700 64px ${body}`;
    c.fillText(String(r.score), W - 118, y + 78);
  });
  c.textAlign = 'center';
  c.fillStyle = CLOTH.muted;
  c.font = `400 34px ${body}`;
  c.fillText('marktinsley-gif.github.io/tulip-mania', W / 2, 1006);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${s.head}. ${s.rows.map((r) => `${r.name} ${r.score}`).join(', ')}.`);
}

/** The drawn canvas as a file, or null where the browser refuses. */
export function pictureFile(canvas) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob ? new File([blob], 'tulip-mania-scores.png', { type: 'image/png' }) : null), 'image/png');
    } catch {
      resolve(null);
    }
  });
}
