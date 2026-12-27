// The game's sounds, made in the browser with Web Audio: there are no sound files.
// Browsers only allow sound after a tap or key press, so app.js calls unlock() on the first one.

/** Every sound a player can switch on or off, in the order the settings list them. */
export const SOUNDS = Object.freeze({
  play: { label: 'A card is played', hint: 'A soft brush on the cloth', on: true },
  win: { label: 'Winning a day', hint: 'Lute notes, one more for each win in the streak', on: true },
  buy: { label: 'Buying a bulb', hint: 'A gavel and coins', on: true },
  rot: { label: 'A bulb rots', hint: 'A sinking note and a dry crumble', on: true },
  trump: { label: 'Trumps change', hint: 'Three church bells', on: true },
  bank: { label: 'Banking a point', hint: 'A coin in a purse', on: true },
  lead: { label: 'Leading next', hint: 'Two taps on a drum', on: true },
  replant: { label: 'Replanting', hint: 'A spade in soil, then a shoot', on: true },
  shuffle: { label: 'Shuffling and dealing', hint: 'A riffle of cards', on: true },
  follow: { label: 'Following suit begins', hint: 'The town crier’s handbell', on: true },
  crash: { label: 'The crash', hint: 'Slow bells and falling notes', on: true },
  turn: { label: 'Your turn', hint: 'A quiet chime each time you can act', on: false },
});

/** Settings before the player changes anything. `sounds` holds only what they changed. */
export const DEFAULT_EFFECTS = Object.freeze({ sound: true, volume: 70, motion: true, sounds: {} });

/** Clean saved settings, which may be old, partial or damaged. */
export function normalizeEffects(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  const volume = Number(s.volume ?? DEFAULT_EFFECTS.volume);
  /** @type {Record<string, boolean>} */
  const sounds = {};
  for (const id of Object.keys(SOUNDS)) if (typeof s.sounds?.[id] === 'boolean') sounds[id] = s.sounds[id];
  return {
    sound: typeof s.sound === 'boolean' ? s.sound : DEFAULT_EFFECTS.sound,
    volume: Number.isFinite(volume) ? Math.min(100, Math.max(0, Math.round(volume))) : DEFAULT_EFFECTS.volume,
    motion: typeof s.motion === 'boolean' ? s.motion : DEFAULT_EFFECTS.motion,
    sounds,
  };
}

/** Whether one sound should be heard under these settings. */
export const soundIsOn = (effects, id) => effects.sound && (effects.sounds[id] ?? SOUNDS[id]?.on ?? false);

/** @type {AudioContext | null} */
let ac = null;
/** @type {GainNode | null} */
let out = null;

/** Start or wake the browser's audio. Call it from a tap, click or key press. */
export function unlock() {
  try {
    const Ctx = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    if (!Ctx) return;
    if (!ac) {
      ac = /** @type {AudioContext} */ (new Ctx());
      const limiter = ac.createDynamicsCompressor();
      out = ac.createGain();
      out.connect(limiter).connect(ac.destination);
    }
    if (ac.state !== 'running') ac.resume().catch(() => {});
  } catch {
    // No sound here. The game plays on in silence.
  }
}

/** One note that fades away, sliding from `f` to `to`. */
function tone(f, at = 0, len = 0.5, vol = 0.25, type = /** @type {OscillatorType} */ ('triangle'), to = f) {
  const t = ac.currentTime + at;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + len + 0.05);
}

/** A lute-like pluck: a few harmonics that die away at different speeds. */
const pluck = (f, at = 0, vol = 0.22) => [1, 2, 3, 4].forEach((n) => tone(f * n, at, 1.1 / n, vol / (n * n), 'sine'));

/** A bell: harmonics that don't quite line up, ringing on. */
const bell = (f, at = 0, vol = 0.16, len = 2) =>
  [[1, 1], [2.01, 0.7], [2.76, 0.5], [5.4, 0.25]].forEach(([m, l], i) => tone(f * m, at, l * len, vol / (i + 1), 'sine'));

/** A burst of filtered noise: paper, wood, soil. `attack` is how long it takes to swell, in seconds. */
function noise(at, len, vol, freq, q = 1, type = /** @type {BiquadFilterType} */ ('bandpass'), to = freq, attack = 0) {
  const t = ac.currentTime + at;
  const buffer = ac.createBuffer(1, Math.ceil(ac.sampleRate * len), ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
  const src = ac.createBufferSource();
  const filter = ac.createBiquadFilter();
  const g = ac.createGain();
  src.buffer = buffer;
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(freq, t);
  filter.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(attack ? 0 : vol, t);
  if (attack) g.gain.linearRampToValueAtTime(vol, t + attack);
  src.connect(filter).connect(g).connect(out);
  src.start(t);
}

const LUTE = [392, 440, 523.25, 587.33, 659.25, 783.99, 880, 1046.5];

/** @type {Record<string, (n: number) => void>} */
const MAKE = {
  play: () => {
    // Heard about 100 times a game, so it is quiet and dull: a brush of felt, with no click.
    const vary = 0.9 + Math.random() * 0.2; // no two cards land quite alike
    noise(0, 0.16, 0.26, 1000 * vary, 0.5, 'lowpass', 350 * vary, 0.03);
    noise(0.1, 0.09, 0.42, 320 * vary, 0.7, 'lowpass', 180 * vary, 0.012);
  },
  win: (n) => {
    const notes = Math.min(LUTE.length, 2 + n);
    for (let i = 0; i < notes; i++) pluck(LUTE[i], i * 0.13);
    if (n >= 3) bell(1046.5, notes * 0.13, 0.1);
  },
  buy: () => {
    noise(0, 0.06, 1.2, 300, 1, 'lowpass');
    noise(0.17, 0.06, 1.2, 300, 1, 'lowpass');
    [3100, 3700, 3300, 4200].forEach((f, i) => tone(f, 0.42 + i * 0.07, 0.16, 0.05, 'square', f * 0.98));
  },
  rot: () => {
    tone(196, 0, 1.1, 0.2, 'triangle', 92);
    tone(207, 0.05, 1.1, 0.1, 'sawtooth', 87);
    noise(0.25, 0.7, 0.25, 700, 3, 'bandpass', 180);
  },
  trump: () => [523.25, 659.25, 783.99].forEach((f, i) => bell(f, i * 0.22)),
  bank: () => {
    bell(2900, 0, 0.08, 1.2);
    bell(3600, 0.09, 0.08, 1.2);
    noise(0.2, 0.08, 0.7, 260, 1, 'lowpass');
  },
  lead: () => [0, 0.16].forEach((at) => (tone(150, at, 0.22, 0.4, 'sine', 70), noise(at, 0.05, 0.4, 900))),
  replant: () => {
    noise(0, 0.16, 0.8, 500, 1, 'lowpass', 200);
    noise(0.24, 0.16, 0.8, 600, 1, 'lowpass', 200);
    [523.25, 659.25, 880].forEach((f, i) => pluck(f, 0.5 + i * 0.09, 0.16));
  },
  shuffle: () => {
    for (let i = 0; i < 14; i++) noise(i * 0.032, 0.04, 0.35, 1800 + Math.random() * 1500, 0.8);
    noise(0.5, 0.08, 0.7, 500, 1, 'lowpass');
  },
  follow: () => {
    for (let i = 0; i < 6; i++) bell(i % 2 ? 1174.7 : 987.8, i * 0.12, 0.09, 0.9);
  },
  crash: () => {
    bell(196, 0, 0.3, 2.4);
    bell(196, 0.9, 0.26, 2.4);
    [783.99, 659.25, 523.25, 440, 392, 329.63, 261.63, 196].forEach((f, i) => pluck(f, 0.4 + i * 0.14, 0.2));
    noise(0.5, 1.3, 0.25, 900, 0.6, 'bandpass', 200);
  },
  turn: () => {
    pluck(659.25, 0, 0.09);
    pluck(880, 0.1, 0.09);
  },
};

/**
 * Make a sound now. `n` is the length of the win streak, for the lute.
 * @param {string} id
 * @param {number} volume 0 to 100
 */
export function makeSound(id, volume, n = 1) {
  if (!ac || !out || ac.state !== 'running' || volume <= 0) return;
  try {
    out.gain.value = (volume / 100) ** 1.5 * 1.2;
    MAKE[id]?.(n);
  } catch {
    // A sound that fails is not worth interrupting a game for.
  }
}
