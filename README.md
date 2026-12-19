# Tulip Mania (Project Narmer)

A four-player trick-taking deck-builder played with a standard 52-card deck, with computer players
and online tables: host a table, send friends its code, and computer players fill the empty seats.

**Play it:** https://marktinsley-gif.github.io/tulip-mania/

## Editions
- Website (`docs/`, served by GitHub Pages): the friends edition. Online tables connect browsers directly
  (WebRTC through PeerJS's free public introduction server, `js/net/peer.js`), so friends need only the code.
  Rebuild it with `tools/build-site.sh`, which copies the code into `docs/`.
- Friends edition on Claude (`release/index.html`) and the playtest edition (`index.html`, every rule switch):
  online tables use the Claude artifact platform's `room` capability, so players must be signed in and invited.

Plain JavaScript modules, no build step. Open `index.html` through any static web server
(`npx http-server -c-1 .`), or use the published artifact.

## Layout
- `js/engine/` rules engine. Pure and deterministic: a game is a JSON state changed only by actions
  (`createGame`, `legalActions`, `applyAction`). `viewFor(state, seat)` hides what a seat may not see,
  which is what an online server would send each player. All open rule choices live in `rules.js`.
- `js/ai/` computer players. They only ever receive `viewFor(...)`.
  - `heuristic.js` (Easy, Normal): estimates the chance of each place for each card and what each place
    is worth now (streak points, suit power, value of the best allowed buy, value of rotting the card).
  - `montecarlo.js` (Hard): imagines deals consistent with its view (`determinize.js`) and plays each
    option out to the end of the game with the heuristic player, choosing the best average result.
- `js/net/` online tables: the host's browser runs the game; others get the public view plus their own hand,
  sealed with ECDH + AES-GCM (`seal.js`), and send their moves back (`table.js`, `wire.js`).
- `js/ui/` the web app (start screen, table, dialogs, save and resume in localStorage).
- `tests/` `npm test` (node:test). `tools/arena.js` runs bot tournaments.

## Commands
- `npm test` runs engine and bot tests.
- `npm run typecheck` checks the JSDoc types with TypeScript.
