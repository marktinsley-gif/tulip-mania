// A small, fast, seedable random number generator (mulberry32).
// Its whole state is one 32-bit integer held in a plain object, so a game
// that carries its generator can be saved as JSON and replayed exactly.

/**
 * @typedef {{ s: number }} Rng
 */

/**
 * Turn any string or number into a 32-bit seed.
 * @param {string | number} seed
 */
export function hashSeed(seed) {
  const text = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** @param {string | number} seed @returns {Rng} */
export function createRng(seed) {
  return { s: typeof seed === 'number' ? seed >>> 0 : hashSeed(seed) };
}

/** A float in [0, 1). Advances the generator. @param {Rng} rng */
export function nextFloat(rng) {
  rng.s = (rng.s + 0x6d2b79f5) >>> 0;
  let t = rng.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** An integer in [0, n). @param {Rng} rng @param {number} n */
export function nextInt(rng, n) {
  return Math.floor(nextFloat(rng) * n);
}

/** Shuffle an array in place (Fisher-Yates) and return it. @template T @param {T[]} arr @param {Rng} rng */
export function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = nextInt(rng, i + 1);
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

/** A fresh seed for a new game, from the platform's random source when there is one. */
export function randomSeed() {
  const c = /** @type {any} */ (globalThis).crypto;
  if (c?.getRandomValues) {
    const a = new Uint32Array(1);
    c.getRandomValues(a);
    return a[0] >>> 0;
  }
  return Math.floor(Math.random() * 4294967296) >>> 0;
}
