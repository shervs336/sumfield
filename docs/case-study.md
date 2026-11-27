# Sumfield: case study

**Role:** Game design and development (solo)
**Type:** Realtime multiplayer browser game
**Stack:** Next.js 16, TypeScript, Postgres (Supabase), Supabase Realtime, Server-Sent Events, Web Audio, Tailwind CSS v4, Vitest, Playwright, Vercel
**Links:** [Play](https://sumfield.vercel.app) · [Code](https://github.com/shervs336/sumfield)

![Sumfield](thumbnail@2x.png)

---

## Short version (for a portfolio card)

> An original number game for 2–8 players. Race to claim a line of tiles that adds up to the target. The server is the referee: every move is checked against Postgres under a row lock and broadcast over Supabase Realtime, so two simultaneous claims always produce exactly one winner. Share a link, no sign-up, works on phones.

---

## Problem

Multiplayer games break in the gaps between players: two people tap the same tiles at once, a phone drops off Wi-Fi, someone refreshes mid-game, a clock drifts. I wanted a game that stays fair through all of that, on free infrastructure, without a long-running game server.

## The game

- **Rules:** a 6×6 field of digits and a target. Claim 2–4 tiles in a straight line that add up to it. Longer lines are worth more (2, 3, then 5 points), and a wrong sum costs two seconds.
- **Targets:** each target is picked from sums the remaining board can actually make, preferring ones that need three or four tiles, so there's always something to find.
- **Simple to learn, competitive in practice:** everyone scans the same board, and the fastest eye wins.

![Game](screenshots/desktop/03-game.png)

## Approach

- **Pure rules, authoritative server.** The engine is a set of pure functions (`claim`, `join`, `start`, `tick`), tested directly. The server is the only caller whose result counts.
- **A row lock as the referee.**
  - Each move locks the room's row, applies a rule function and writes the next version.
  - Postgres serializes concurrent moves on the same room. The first valid claim wins, and the loser gets "someone got there first".
- **Broadcast after commit.**
  - Supabase Realtime carries new states to players. Only the server can publish, because it uses the secret key.
  - Versions let clients drop anything stale, and a polling fallback covers missed messages.
- **No accounts:**
  - A seat is a random id plus a secret token in the browser, stored hashed and never broadcast.
  - Reconnects and reloads rejoin with the same score.

## Key decisions

| Decision | Why |
|---|---|
| Server-authoritative rules | Clients can't award themselves tiles or change the clock. They can only ask. |
| `select … for update` per move | Correct ordering of simultaneous claims without a custom lock service or a stateful game server. |
| Supabase Realtime broadcast, SSE locally | Free hosted fan-out in production. Zero setup in development and tests. One `publish()` for both. |
| Versioned states + polling fallback | Realtime messages can be lost or reordered. The game stays correct anyway. |
| Server clock in every response | Countdowns agree across devices, and the server refuses claims after the end. |
| Lockout + 150 ms submission floor | Stops spamming every combination, and keeps the game about adding, not tapping. |

## Challenges

- **Prerendered API route.** With Next 16's Cache Components, a GET handler that only read headers was prerendered at build time as a static 404. The cron route now marks itself dynamic. It was caught by reading the build output, not in production.
- **Open connections in tests.** An SSE stream means a page never goes network-idle. The two-browser tests wait for page load and for specific UI instead.
- **Picking that feels right.**
  - Tiles are tapped one at a time. The selection resets when it stops being a straight line, and submits automatically the moment it adds up.
  - A line that overshoots counts as an attempt, so a wrong guess still costs something.

## Testing

- **27 engine and server tests,** including a full game played to the end, the clock and rematch, seat security, and a two-claim race with exactly one winner.
- **16 two-browser tests** with a desktop host and a phone guest:
  - realtime lobby, a shared target, a tap claim syncing across
  - a claim race, arrow-key play
  - a reload keeping the seat, a late joiner told to wait
  - results and rematch, layout and console checks

## Result

- A complete, fair, mobile-friendly multiplayer game on free tiers, with no game server to keep running.
- **Lighthouse (landing):** desktop 100 / 100 / 100 / 100, mobile 95 / 100 / 100 / 100. Game rooms score 100 / 94 for performance (desktop / mobile) and are deliberately `noindex`.

| Lobby | Phone | Results |
|---|---|---|
| ![Lobby](screenshots/desktop/02-lobby.png) | ![Phone](screenshots/mobile/02-game.png) | ![Results](screenshots/desktop/05-results.png) |

## What I'd do next

- Public quick-match rooms with a lobby browser.
- Daily seeded boards with a shared leaderboard.
- Spectator mode and a replay of each game from its claim log, which is already stored in the state.
