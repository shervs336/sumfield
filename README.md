# Sumfield: a race to add up

**Live:** https://sumfield.vercel.app

An original realtime number game for 2–8 players. Everyone sees the same 6×6 field of digits and a target. Claim a straight line of 2–4 tiles that adds up to the target before anyone else, then a new target appears. Share a link to play: no accounts, works on phones.

![Sumfield](docs/thumbnail@2x.png)

The case study is in [`docs/case-study.md`](docs/case-study.md).

## Screenshots

| Landing | Lobby | Game | Results |
|---|---|---|---|
| ![Landing](docs/screenshots/desktop/01-landing.png) | ![Lobby](docs/screenshots/desktop/02-lobby.png) | ![Game](docs/screenshots/desktop/03-game.png) | ![Results](docs/screenshots/desktop/05-results.png) |

| Dark | Phone | Phone, dark | Phone results |
|---|---|---|---|
| ![Dark](docs/screenshots/desktop/04-game-dark.png) | ![Phone](docs/screenshots/mobile/02-game.png) | ![Phone dark](docs/screenshots/mobile/03-game-dark.png) | ![Phone results](docs/screenshots/mobile/04-results.png) |

## Rules

- Pick 2–4 tiles in a straight line (across or down, no gaps) that add up to the target. Two tiles score 2, three score 3, four score 5.
- The first valid claim wins the tiles. A wrong sum locks you out for two seconds, so random guessing doesn't pay.
- The game ends after two minutes, or when no line can make a target. Most points wins, then the host can start a rematch on a new board.

## How it works

- **Server-authoritative.**
  - Clients only send intents ("claim tiles 13, 14, 15").
  - The rules live in pure functions (`src/game/engine.ts`). The server is the only place they run with authority.
- **One row per room, one lock per move.**
  - Every change runs `select … for update` on the room's row, applies a rule function and writes the next version.
  - Two players claiming the same tiles at the same moment are serialized by Postgres: exactly one wins, and the other is told "someone got there first".
- **Realtime:**
  - After each committed change the server broadcasts the new state over Supabase Realtime, publishing with the secret key. Browsers listen with the publishable key and can't publish.
  - Locally there's no Supabase: the same states go over Server-Sent Events from the dev server.
  - Clients keep only the newest version. If nothing arrives for six seconds they poll, so a dropped connection slows things down without breaking the game.
- **The server's clock.** Every response carries the server time, and clients count down from it. Claims after the end are refused, and a late reader sees the game closed.
- **Seats, not accounts.**
  - Joining issues a random player id and secret token, kept in the browser. Only a SHA-256 hash is stored, in a table that's never broadcast.
  - Reloading or reconnecting rejoins with the same seat and score.
- **Fair play:**
  - The lockout after a wrong sum.
  - A 150 ms floor between one player's submissions.
  - Name sanitizing, a cap of 8 players, no joining mid-game.
  - Per-IP limits on creating rooms.
- **Accessible:**
  - The board is a grid of buttons with row, column and digit labels, navigable with arrow keys.
  - The live running sum and notices are announced.
  - Respects reduced motion. Sound is synthesized with Web Audio (no files) and can be muted.

## Built with

Next.js 16 · TypeScript · Postgres (Supabase) via postgres.js, PGlite locally and in tests · Supabase Realtime broadcast · Server-Sent Events · Web Audio · Tailwind CSS v4 · Vitest · Playwright · Vercel.

## Testing

- **27 unit and integration tests** (`npm test`, real Postgres via PGlite):
  - board generation, line rules, targets that are always possible
  - scoring, lockout, a full game played to the end, the clock, rematch and standings
  - rooms: codes, seat tokens never broadcast, forged seats rejected
  - a **race of two simultaneous claims where exactly one wins**
  - the submission floor, late joins, and the Supabase broadcast request shape
- **16 two-browser tests**, a desktop host and a phone guest:
  - the guest appears in the host's lobby in real time
  - both see the same target, a tap claim syncs to the other player
  - a simultaneous claim race, the running sum, arrow-key play
  - a reload keeps the seat and score, a late joiner is told to wait
  - both reach the results, and a rematch resets everyone
  - no sideways scroll, no console errors

## Lighthouse

| | Performance | Accessibility | Best Practices | SEO |
|---|---|---|---|---|
| Desktop: landing | 100 | 100 | 100 | 100 |
| Mobile: landing | 95 | 100 | 100 | 100 |
| Desktop / mobile: a game room | 100 / 94 | 100 | 100 | 60* |

* Room pages are `noindex` on purpose: they're private game links, not pages for search engines.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000, in-memory Postgres and SSE, nothing to set up
npm test
```

Open the room link in a second browser (or a phone on the same network) to play against yourself.

### Deploy

1. Supabase → SQL editor: run [`db/schema.sql`](db/schema.sql) (its own `sumfield` schema, with Row Level Security on).
2. Vercel: import the repo and set these environment variables (names are in [`.env.example`](.env.example)):
   - `DATABASE_URL`: the transaction pooler string
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`
   - `CRON_SECRET`
3. A daily Vercel Cron deletes rooms untouched for two days.

## Project structure

```
src/game/engine.ts   the rules: board, lines, targets, claims, lobby, clock, rematch (pure)
src/server/          rooms (locked transactions, seats), realtime (Supabase + SSE), http routes, db
src/lib/client.ts    room hook (realtime + polling fallback, version ordering, clock sync), sound
src/components/      landing start form, game (join, lobby, board, scores, results)
db/schema.sql        rooms + seats
tests/               engine and server tests
```

## What I learned

- **Put the referee in the database.** Row locks turned "who clicked first?" into a solved problem instead of a distributed-systems one.
- **Realtime is a notification, not the source of truth.** Versions, a polling fallback and refetch on focus make missed messages harmless.
- **Design the fail states early.** A lockout for wrong sums, a clear "too slow" message and a late-joiner screen made the game feel fair.
- **Test with two real browsers.** Driving a desktop host and a phone guest at the same time caught issues single-page tests never would.

_Edit these in your own words before sharing._
