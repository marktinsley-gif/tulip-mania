// Two editions share this code. The page says which it is with
// <meta name="tulip-edition" content="release">:
//   playtest (default): every rule switch and the testing tools;
//   release: the agreed rules, fixed, for sharing with friends.

const meta = typeof document !== 'undefined' ? document.querySelector('meta[name="tulip-edition"]') : null;

export const RELEASE = meta?.getAttribute('content') === 'release';

// The website edition (outside Claude) adds <meta name="tulip-online" content="direct">:
// online tables connect browsers directly, so friends need only the table code.
const online = typeof document !== 'undefined' ? document.querySelector('meta[name="tulip-online"]') : null;

export const DIRECT = online?.getAttribute('content') === 'direct';
