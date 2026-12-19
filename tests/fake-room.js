// A stand-in for the platform's `room` capability, for tests: several
// "devices" share named rooms in one process. It keeps to the platform's
// rules that matter here: presence is merged per field, limited to 4 KiB,
// delivered to everyone (asynchronously), and stamped with the sender's peer.

import { PRESENCE_LIMIT, byteSize } from '../js/net/wire.js';

export class FakeHub {
  constructor() {
    this.rooms = new Map(); // name -> Map(peer -> member)
    this.count = 0;
    this.maxPresence = 0;
  }

  /** A device's lobby: what claude.use('room') gives that device. */
  device(by = null) {
    const hub = this;
    const peer = `peer${++this.count}`;
    return {
      peer,
      async join(name) {
        if (!/^[a-z0-9][a-z0-9_.-]{0,47}$/.test(name)) throw Object.assign(new Error('bad name'), { code: 'invalid_argument' });
        if (!hub.rooms.has(name)) hub.rooms.set(name, new Map());
        const members = hub.rooms.get(name);
        const me = { peer, by, presence: {}, updatedAt: Date.now(), handlers: new Set() };
        members.set(peer, me);
        hub.notify(name);
        const view = () =>
          Object.freeze(
            [...members.values()].map((m) => Object.freeze({ peer: m.peer, by: m.by, isMe: m.peer === peer, sameTab: m.peer === peer, kind: 'viewer', guest: false, presence: m.presence, updatedAt: m.updatedAt })),
          );
        return {
          name,
          peers: view,
          async presence(patch) {
            const next = { ...me.presence };
            for (const [k, v] of Object.entries(patch)) {
              if (v === null) delete next[k];
              else next[k] = structuredClone(v);
            }
            const size = byteSize(next);
            if (size > PRESENCE_LIMIT) throw Object.assign(new Error(`presence is ${size} bytes`), { code: 'invalid_argument' });
            hub.maxPresence = Math.max(hub.maxPresence, size);
            me.presence = Object.freeze(next);
            me.updatedAt = Date.now();
            hub.notify(name);
          },
          onPeers(fn) {
            const h = () => fn({ peers: view(), joined: [], left: [], updated: [] });
            me.handlers.add(h);
            queueMicrotask(h);
            return () => me.handlers.delete(h);
          },
          connected: () => members.has(peer),
          onConnection(fn) {
            queueMicrotask(() => fn(true));
            return () => {};
          },
          async leave() {
            members.delete(peer);
            hub.notify(name);
          },
        };
      },
    };
  }

  notify(name) {
    const members = this.rooms.get(name);
    if (!members) return;
    setTimeout(() => {
      for (const m of members.values()) for (const h of m.handlers) h();
    }, 1);
  }
}
