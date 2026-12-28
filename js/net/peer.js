// Online tables without accounts: a direct connection between browsers.
//
// The website edition (not the Claude pages, which block direct connections)
// can't use the platform's room, so this file offers the same calls as a
// named room, built on WebRTC data channels through the PeerJS library
// (vendor/peerjs-1.5.4.min.js). PeerJS's free public server only introduces
// the browsers; after that they talk directly.
//
// The host's browser is reachable at an id made from the table code. Every
// friend connects to it, and the host passes everyone's shared state on to
// everyone, so each device sees the whole table, as in the platform's room.
// HostTable and GuestTable (table.js) run on top unchanged.

const LIB = 'vendor/peerjs-1.5.4.min.js';
const ID_PREFIX = 'tulipmania-v1-';
const RETRY_MS = 3000;
const OPEN_MS = 15000; // give up on the connection service after this
const ANSWER_MS = 12000; // a host that has just vanished may never answer, and no error comes: ask again
// Host and friends say "still here" this often. A page that dies suddenly says
// no goodbye, so a friend who misses several in a row connects again.
const BEAT_MS = 4000;
const MISSED_BEATS = 3;
// A friend silent this long counts as gone: long enough that locking the phone
// for a moment doesn't lose the seat. Counted in the host's own beats, not by
// the clock: if the host's device sleeps, the friends haven't gone anywhere.
const SILENT_BEATS = 60000 / BEAT_MS;

/** @type {Promise<any> | null} */
let libPromise = null;

/** Load PeerJS once. Resolves to its Peer class, or null when it can't load. */
export function loadPeer() {
  if (!libPromise) {
    libPromise = new Promise((resolve) => {
      const g = /** @type {any} */ (globalThis);
      if (g.Peer) return resolve(g.Peer);
      const s = document.createElement('script');
      s.src = LIB;
      s.onload = () => resolve(g.Peer ?? null);
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    });
  }
  return libPromise;
}

/** Whether this browser can make direct connections at all. */
export function peerSupported() {
  return typeof RTCPeerConnection === 'function';
}

const freeze = (v) => Object.freeze(v);

/**
 * A lobby for direct connections. `join(name, role)` opens the table as its
 * host or joins it as a guest.
 */
export function peerLobby(Peer) {
  return {
    /** @param {string} name @param {'host' | 'guest'} role */
    join(name, role) {
      return role === 'host' ? hostRoom(Peer, name) : guestRoom(Peer, name);
    },
  };
}

/** The shared parts of a room: who is here, and listeners. */
function roomCore(name) {
  const core = {
    name,
    me: '',
    members: new Map(), // peer -> { peer, presence, updatedAt }
    peerHandlers: new Set(),
    connHandlers: new Set(),
    isConnected: false,
    timer: 0,
    view() {
      return freeze(
        [...core.members.values()].map((m) =>
          freeze({ peer: m.peer, by: null, isMe: m.peer === core.me, sameTab: m.peer === core.me, kind: 'viewer', guest: false, presence: m.presence, updatedAt: m.updatedAt }),
        ),
      );
    },
    changed() {
      if (core.timer) return;
      core.timer = requestAnimationFrame(() => {
        core.timer = 0;
        const peers = core.view();
        for (const h of core.peerHandlers) h({ peers, joined: [], left: [], updated: [] });
      });
    },
    setConnected(v) {
      if (core.isConnected === v) return;
      core.isConnected = v;
      for (const h of core.connHandlers) h(v);
    },
    set(peer, presence) {
      core.members.set(peer, { peer, presence: freeze(presence), updatedAt: Date.now() });
      core.changed();
    },
    api(extra) {
      return {
        name,
        peers: () => core.view(),
        onPeers(fn) {
          core.peerHandlers.add(fn);
          queueMicrotask(() => fn({ peers: core.view(), joined: [], left: [], updated: [] }));
          return () => core.peerHandlers.delete(fn);
        },
        connected: () => core.isConnected,
        onConnection(fn) {
          core.connHandlers.add(fn);
          queueMicrotask(() => fn(core.isConnected));
          return () => core.connHandlers.delete(fn);
        },
        ...extra,
      };
    },
  };
  return core;
}

/** Plain JSON only, so nothing odd crosses between devices. */
const clean = (v) => {
  try {
    return JSON.parse(JSON.stringify(v ?? {}));
  } catch {
    return {};
  }
};

function openPeer(Peer, id) {
  return new Promise((resolve, reject) => {
    // Tests point this at a local server; the site uses PeerJS's public one.
    const options = { debug: 0, ...(/** @type {any} */ (globalThis).TULIP_PEER_OPTIONS ?? {}) };
    const peer = id ? new Peer(id, options) : new Peer(options);
    const fail = (e) => {
      clearTimeout(timer);
      peer.off('open', ok);
      peer.off('error', fail);
      peer.destroy();
      reject(e);
    };
    const timer = setTimeout(() => fail(new Error('Timed out reaching the connection service.')), OPEN_MS);
    const ok = () => {
      clearTimeout(timer);
      peer.off('error', fail);
      resolve(peer);
    };
    peer.once('open', ok);
    peer.once('error', fail);
  });
}

async function hostRoom(Peer, name) {
  const core = roomCore(name);
  let peer;
  try {
    peer = await openPeer(Peer, ID_PREFIX + name);
  } catch (e) {
    throw Object.assign(new Error(e?.type === 'unavailable-id' ? 'That table code is in use.' : 'Could not reach the connection service.'), { code: e?.type === 'unavailable-id' ? 'limit_reached' : 'upstream_error' });
  }
  core.me = peer.id;
  core.members.set(core.me, { peer: core.me, presence: freeze({}), updatedAt: Date.now() });
  core.setConnected(true);
  const conns = new Map(); // guest peer id -> DataConnection

  const silent = new Map(); // guest peer id -> beats since its last one, once it sends any

  // A friend's token is what gives their seat back, so it stays with the host.
  const shown = ({ tok, ...presence }) => presence;
  const everyone = () => [...core.members.values()].map((m) => ({ peer: m.peer, presence: shown(m.presence) }));
  const sendAll = (msg) => {
    for (const c of conns.values()) if (c.open) c.send(msg);
  };

  const drop = (id) => {
    const conn = conns.get(id);
    conns.delete(id);
    silent.delete(id);
    if (!core.members.delete(id)) return;
    core.changed();
    sendAll({ t: 'gone', peer: id });
    conn?.close();
  };
  const beat = setInterval(() => {
    sendAll({ t: 'beat' });
    for (const [id, n] of [...silent]) {
      if (n < SILENT_BEATS) silent.set(id, n + 1);
      else drop(id);
    }
  }, BEAT_MS);

  peer.on('connection', (conn) => {
    conn.on('open', () => {
      const old = conns.get(conn.peer);
      conns.set(conn.peer, conn);
      silent.delete(conn.peer);
      old?.close();
      // A friend connecting again keeps what they had shared.
      const presence = core.members.get(conn.peer)?.presence ?? {};
      core.set(conn.peer, presence);
      conn.send({ t: 'all', members: everyone() });
      sendAll({ t: 'p', peer: conn.peer, presence: shown(presence) });
    });
    conn.on('data', (msg) => {
      if (msg?.t === 'beat' && conns.get(conn.peer) === conn) silent.set(conn.peer, 0);
      if (!msg || msg.t !== 'p' || conns.get(conn.peer) !== conn) return;
      const presence = clean(msg.presence);
      core.set(conn.peer, presence); // a guest speaks only for itself
      sendAll({ t: 'p', peer: conn.peer, presence: shown(presence) });
    });
    const gone = () => {
      if (conns.get(conn.peer) === conn) drop(conn.peer);
    };
    conn.on('close', gone);
    conn.on('error', gone);
  });
  peer.on('disconnected', () => {
    // Lost the introduction service: open connections carry on; try to get back for newcomers.
    setTimeout(() => !peer.destroyed && peer.reconnect(), RETRY_MS);
  });

  return core.api({
    async presence(patch) {
      const next = { ...core.members.get(core.me).presence };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      const presence = clean(next);
      core.set(core.me, presence);
      sendAll({ t: 'p', peer: core.me, presence });
    },
    async leave() {
      clearInterval(beat);
      sendAll({ t: 'gone', peer: core.me });
      core.setConnected(false);
      setTimeout(() => peer.destroy(), 200);
    },
  });
}

async function guestRoom(Peer, name) {
  const core = roomCore(name);
  let peer;
  try {
    peer = await openPeer(Peer, null);
  } catch {
    throw Object.assign(new Error('Could not reach the connection service.'), { code: 'upstream_error' });
  }
  core.me = peer.id;
  let mine = {};
  core.members.set(core.me, { peer: core.me, presence: freeze({}), updatedAt: Date.now() });
  let conn = null; // the latest attempt, open or not
  let closed = false;
  let timer = null;
  let missed = null; // beats missed in a row; null until this host has sent one

  /** Without the host there is nobody else to see. */
  const alone = () => {
    core.setConnected(false);
    for (const p of [...core.members.keys()]) if (p !== core.me) core.members.delete(p);
    core.changed();
  };
  const later = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(connect, ms);
  };
  function connect() {
    if (closed || peer.destroyed) return;
    missed = null;
    const old = conn;
    const c = peer.connect(ID_PREFIX + name, { reliable: true, serialization: 'json' });
    conn = c ?? null;
    old?.close();
    later(c ? ANSWER_MS : RETRY_MS);
    if (!c) return; // cut off from the connection service for a moment
    const lost = () => {
      if (conn !== c || closed) return;
      conn = null;
      alone();
      later(RETRY_MS);
    };
    c.on('open', () => {
      if (conn !== c) return;
      clearTimeout(timer);
      core.setConnected(true);
      c.send({ t: 'p', presence: mine });
      c.send({ t: 'beat' }); // at once, so the host also notices a friend who goes silent straight after joining
    });
    c.on('data', (msg) => {
      if (conn !== c || !msg || typeof msg !== 'object') return;
      if (msg.t === 'beat' || missed !== null) missed = 0;
      if (msg.t === 'beat') {
        c.send({ t: 'beat' });
      } else if (msg.t === 'all' && Array.isArray(msg.members)) {
        for (const m of msg.members) if (m?.peer && m.peer !== core.me) core.set(String(m.peer), clean(m.presence));
      } else if (msg.t === 'p' && msg.peer && msg.peer !== core.me) {
        core.set(String(msg.peer), clean(msg.presence));
      } else if (msg.t === 'gone' && msg.peer) {
        core.members.delete(String(msg.peer));
        core.changed();
      }
    });
    c.on('close', lost);
    c.on('error', lost);
  }
  const watch = setInterval(() => {
    if (missed === null || ++missed <= MISSED_BEATS) return;
    alone();
    connect();
  }, BEAT_MS);
  // A host that isn't there yet shows as an error on the peer, not the connection.
  peer.on('error', (e) => {
    if (e?.type === 'peer-unavailable' && !core.isConnected) later(RETRY_MS);
  });
  peer.on('disconnected', () => setTimeout(() => !peer.destroyed && peer.reconnect(), RETRY_MS));
  connect();

  return core.api({
    async presence(patch) {
      const next = { ...mine };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      mine = clean(next);
      core.set(core.me, mine);
      if (conn?.open) conn.send({ t: 'p', presence: mine });
    },
    async leave() {
      closed = true;
      clearTimeout(timer);
      clearInterval(watch);
      core.setConnected(false);
      conn?.close();
      setTimeout(() => peer.destroy(), 200);
    },
  });
}
