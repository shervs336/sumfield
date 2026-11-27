import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { claim, join, leave, newGame, start, tick, type ClaimResult, type GameState } from "@/game/engine";
import type { Db } from "./db";
import { publish } from "./realtime";

export class GameError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly reason?: string,
  ) {
    super(message);
  }
}

// No 0/O, 1/I/L: codes get read aloud and typed on phones.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const newCode = () => Array.from(randomBytes(6), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
const newId = () => randomBytes(9).toString("base64url");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const seed = () => randomBytes(4).readUInt32LE(0);

export function cleanName(raw: unknown): string {
  const name = String(raw ?? "")
    .replace(/[\p{C}<>]/gu, "")
    .trim()
    .slice(0, 16);
  if (!name) throw new GameError(422, "Pick a name (1–16 characters).");
  return name;
}

export interface Seat {
  playerId: string;
  token: string;
}

export interface Deps {
  db: Db;
  now?: () => number;
  publish?: (s: GameState) => Promise<void>;
}

async function load(db: Db, code: string, lock = false): Promise<GameState> {
  const [row] = await db.query<{ state: GameState | string }>(`select state from sumfield.rooms where code = $1${lock ? " for update" : ""}`, [code]);
  if (!row) throw new GameError(404, "No room with that code. Check it, or start a new one.");
  return typeof row.state === "string" ? JSON.parse(row.state) : row.state;
}

/**
 * The only way state changes: lock the room row, apply a pure rule function, write the next
 * version, then broadcast. Two players' moves on the same room run one after the other, so
 * the first valid claim always wins and nobody can overwrite a newer state.
 */
async function mutate<T>(deps: Deps, code: string, fn: (s: GameState, now: number) => { state: GameState | null; result: T }): Promise<{ state: GameState; result: T }> {
  const now = (deps.now ?? Date.now)();
  const out = await deps.db.tx(async (tx) => {
    const current = await load(tx, code, true);
    const { state, result } = fn(current, now);
    if (state && state.version !== current.version) {
      await tx.query("update sumfield.rooms set state = $2, version = $3, updated_at = now() where code = $1", [code, state, state.version]);
    }
    return { state: state ?? current, result, changed: !!state && state.version !== current.version };
  });
  if (out.changed) await (deps.publish ?? publish)(out.state);
  return { state: out.state, result: out.result };
}

async function verify(db: Db, code: string, seat: Partial<Seat>) {
  if (!seat.playerId || !seat.token) throw new GameError(401, "Join the room first.");
  const [row] = await db.query<{ token_hash: string }>("select token_hash from sumfield.seats where code = $1 and player_id = $2", [code, seat.playerId]);
  const a = Buffer.from(row?.token_hash ?? "");
  const b = Buffer.from(hash(seat.token));
  if (!row || a.length !== b.length || !timingSafeEqual(a, b)) throw new GameError(401, "Your seat in this room has expired. Join again.");
}

export async function createRoom(deps: Deps, rawName: string) {
  const name = cleanName(rawName);
  const seat: Seat = { playerId: newId(), token: newId() + newId() };
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    const state = newGame(code, { id: seat.playerId, name }, (deps.now ?? Date.now)(), seed());
    const inserted = await deps.db.query("insert into sumfield.rooms (code, state, version) values ($1, $2, $3) on conflict (code) do nothing returning code", [code, state, state.version]);
    if (!inserted.length) continue;
    await deps.db.query("insert into sumfield.seats (code, player_id, token_hash) values ($1, $2, $3)", [code, seat.playerId, hash(seat.token)]);
    return { code, seat, state };
  }
  throw new GameError(503, "Couldn't create a room. Try again.");
}

/** Joins a room, or rejoins it with an existing seat (after a refresh or a dropped connection). */
export async function joinRoom(deps: Deps, code: string, rawName: string, existing?: Partial<Seat>) {
  const name = cleanName(rawName);
  let seat: Seat;
  if (existing?.playerId && existing.token) {
    await verify(deps.db, code, existing);
    seat = existing as Seat;
  } else seat = { playerId: newId(), token: newId() + newId() };
  const { state } = await mutate(deps, code, (s, now) => {
    const next = join(s, { id: seat.playerId, name }, now);
    if ("error" in next) throw new GameError(409, next.error);
    return { state: next, result: null };
  });
  if (!existing?.token) await deps.db.query("insert into sumfield.seats (code, player_id, token_hash) values ($1, $2, $3)", [code, seat.playerId, hash(seat.token)]);
  return { seat, state };
}

export async function startGame(deps: Deps, code: string, seat: Partial<Seat>) {
  await verify(deps.db, code, seat);
  return (
    await mutate(deps, code, (s, now) => {
      const next = start(s, seat.playerId!, now, seed());
      if ("error" in next) throw new GameError(409, next.error);
      return { state: next, result: null };
    })
  ).state;
}

export async function claimTiles(deps: Deps, code: string, seat: Partial<Seat>, tiles: unknown): Promise<{ state: GameState; result: ClaimResult }> {
  await verify(deps.db, code, seat);
  if (!Array.isArray(tiles) || tiles.length > 4 || !tiles.every((t) => Number.isInteger(t))) throw new GameError(422, "Send the tiles as a list of indexes.");
  // A floor on how often one player can submit, on top of the game's lockout for wrong sums.
  const [recent] = await deps.db.query(
    "update sumfield.seats set last_move_at = now() where code = $1 and player_id = $2 and (last_move_at is null or last_move_at < now() - interval '150 milliseconds') returning player_id",
    [code, seat.playerId],
  );
  if (!recent) throw new GameError(429, "Slow down a little.");
  return mutate(deps, code, (s, now) => {
    const r = claim(s, seat.playerId!, tiles as number[], now);
    return { state: r.ok ? r.state : (r.state ?? null), result: r };
  });
}

export async function leaveRoom(deps: Deps, code: string, seat: Partial<Seat>) {
  await verify(deps.db, code, seat);
  return (await mutate(deps, code, (s) => ({ state: leave(s, seat.playerId!), result: null }))).state;
}

/** Ends a game whose clock has run out. Clients call it when their countdown hits zero. */
export async function tickRoom(deps: Deps, code: string) {
  return (await mutate(deps, code, (s, now) => ({ state: tick(s, now), result: null }))).state;
}

export async function getRoom(deps: Deps, code: string) {
  const state = await load(deps.db, code);
  // A finished clock is applied on read too, so a late joiner never sees a frozen game.
  if (state.phase === "playing" && state.endsAt != null && (deps.now ?? Date.now)() >= state.endsAt) return tickRoom(deps, code);
  return state;
}

/** Rooms untouched for two days are deleted. */
export async function sweepRooms(db: Db) {
  const rows = await db.query("delete from sumfield.rooms where updated_at < now() - interval '2 days' returning code");
  return rows.length;
}
