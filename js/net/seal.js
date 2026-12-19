// Sealing a player's hand so that only their device can read it.
//
// Everything in a shared room reaches everyone in it, so the host cannot just
// send hands. Each device makes an ECDH key pair and shares the public half;
// the host and each guest then agree a secret key that nobody else in the
// room can work out, and the host seals that guest's hand with AES-GCM. The
// game, seat and move number are bound into the seal, so an old hand cannot
// be passed off as a new one.

const subtle = () => globalThis.crypto.subtle;

const toB64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const fromB64 = (text) => Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));

/** A new key pair for this device and this table. */
export async function makeKeys() {
  const pair = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
  const raw = await subtle().exportKey('raw', pair.publicKey);
  return { privateKey: pair.privateKey, publicText: toB64(raw) };
}

/** The secret key shared with the holder of `theirPublicText`. */
export async function sharedKey(myPrivateKey, theirPublicText) {
  const theirs = await subtle().importKey('raw', fromB64(theirPublicText), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  return subtle().deriveKey({ name: 'ECDH', public: theirs }, myPrivateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const encoder = new TextEncoder();

/** Seal a JSON value. `label` must match when it is opened. */
export async function seal(key, value, label) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const data = encoder.encode(JSON.stringify(value));
  const sealed = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(label) }, key, data);
  return { i: toB64(iv), c: toB64(sealed) };
}

/** Open a sealed value. Throws if it was not sealed for this key and label. */
export async function unseal(key, box, label) {
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(box.i), additionalData: encoder.encode(label) }, key, fromB64(box.c));
  return JSON.parse(new TextDecoder().decode(plain));
}

export const handLabel = (gameId, seat, moves) => `tulip|${gameId}|${seat}|${moves}`;
