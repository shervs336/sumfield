/**
 * Sumfield's rules, as pure functions. The server is the only place they run with authority:
 * clients send intents ("claim these tiles"), the server validates them against the stored
 * state and broadcasts the result.
 *
 * The game: a 6×6 field of digits and a target number. Claim a straight line of 2–4 adjacent,
 * unclaimed tiles (in a row or a column) that adds up to the target. First valid claim wins the
 * tiles; a new target appears. Most points when the clock runs out (or no target is possible) wins.
 */

export const SIZE = 6;
export const GAME_SECONDS = 120;
export const MAX_PLAYERS = 8;
export const LOCKOUT_MS = 2000;
export const COLORS = ["#e4572e", "#2b7de9", "#17a66b", "#c48a00", "#9b5de5", "#e0457b", "#00a5a8", "#6b7a8f"] as const;

/** Points for a claim of n tiles: longer lines are worth more than their length. */
export const POINTS: Record<number, number> = { 2: 2, 3: 3, 4: 5 };

export interface Player {
  id: string;
  name: string;
  color: string;
  score: number;
  claims: number;
  /** Wrong claims lock a player out briefly, so guessing at random doesn't pay. */
  lockedUntil: number;
  /** Last time the player was heard from; used for the "away" dot. */
  seenAt: number;
}

export interface Claim {
  player: string;
  tiles: number[];
  sum: number;
  at: number;
}

export interface GameState {
  code: string;
  phase: "lobby" | "playing" | "finished";
  hostId: string;
  players: Player[];
  /** Digits 1–9, row-major. */
  board: number[];
  /** Player id per tile, or null. */
  owner: (string | null)[];
  target: number | null;
  startedAt: number | null;
  endsAt: number | null;
  claims: Claim[];
  seed: number;
  round: number;
  /** Increments on every change; clients ignore older states. */
  version: number;
}

// ---------- Randomness ----------

/** mulberry32: small, fast, seedable. Same seed, same board, which makes tests and replays exact. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeBoard(seed: number): number[] {
  const r = rng(seed);
  // Slightly favour small digits: more ways to make a sum, so more targets stay possible.
  const weights = [0, 14, 14, 13, 12, 11, 10, 9, 9, 8];
  const total = weights.reduce((a, b) => a + b, 0);
  return Array.from({ length: SIZE * SIZE }, () => {
    let x = r() * total;
    for (let d = 1; d <= 9; d++) {
      x -= weights[d]!;
      if (x < 0) return d;
    }
    return 9;
  });
}

// ---------- Geometry ----------

const rowOf = (i: number) => Math.floor(i / SIZE);
const colOf = (i: number) => i % SIZE;

/** True if the tiles form one straight, gap-free run in a row or a column. */
export function isLine(tiles: number[]): boolean {
  if (tiles.length < 2 || tiles.length > 4) return false;
  if (new Set(tiles).size !== tiles.length) return false;
  if (tiles.some((t) => !Number.isInteger(t) || t < 0 || t >= SIZE * SIZE)) return false;
  const sorted = [...tiles].sort((a, b) => a - b);
  const sameRow = sorted.every((t) => rowOf(t) === rowOf(sorted[0]!));
  const sameCol = sorted.every((t) => colOf(t) === colOf(sorted[0]!));
  if (sameRow) return sorted.every((t, i) => i === 0 || t === sorted[i - 1]! + 1);
  if (sameCol) return sorted.every((t, i) => i === 0 || t === sorted[i - 1]! + SIZE);
  return false;
}

/** Every claimable line on the current board, with its sum. */
export function allLines(board: number[], owner: (string | null)[]): { tiles: number[]; sum: number }[] {
  const out: { tiles: number[]; sum: number }[] = [];
  for (let i = 0; i < SIZE * SIZE; i++) {
    for (const step of [1, SIZE]) {
      const tiles = [i];
      let sum = board[i]!;
      if (owner[i]) continue;
      for (let k = 1; k < 4; k++) {
        const next = i + step * k;
        if (step === 1 && rowOf(next) !== rowOf(i)) break;
        if (next >= SIZE * SIZE || owner[next]) break;
        tiles.push(next);
        sum += board[next]!;
        out.push({ tiles: [...tiles], sum });
      }
    }
  }
  return out;
}

/**
 * Picks the next target: a sum that at least one line on the board makes, preferring sums
 * that need three or four tiles (more interesting to find), and never the previous target.
 * Returns null when nothing is left to claim.
 */
export function pickTarget(board: number[], owner: (string | null)[], seed: number, previous: number | null): number | null {
  const lines = allLines(board, owner);
  if (!lines.length) return null;
  const counts = new Map<number, { total: number; long: number }>();
  for (const l of lines) {
    const c = counts.get(l.sum) ?? { total: 0, long: 0 };
    c.total++;
    if (l.tiles.length >= 3) c.long++;
    counts.set(l.sum, c);
  }
  let options = [...counts.entries()].filter(([sum, c]) => sum !== previous && c.long > 0 && sum >= 8);
  if (!options.length) options = [...counts.entries()].filter(([sum]) => sum !== previous);
  if (!options.length) options = [...counts.entries()];
  options.sort((a, b) => a[0] - b[0]);
  return options[Math.floor(rng(seed)() * options.length)]![0];
}

// ---------- Moves ----------

export type ClaimResult =
  | { ok: true; state: GameState; points: number }
  | { ok: false; reason: "not_playing" | "time_up" | "locked" | "not_a_line" | "taken" | "wrong_sum" | "not_in_game"; message: string; state?: GameState };

/** Validates and applies a claim. Wrong sums lock the player out; slow claims (taken tiles) don't. */
export function claim(state: GameState, playerId: string, tiles: number[], now: number): ClaimResult {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, reason: "not_in_game", message: "You're not in this game." };
  if (state.phase !== "playing" || state.target == null) return { ok: false, reason: "not_playing", message: "The game isn't running." };
  if (state.endsAt != null && now >= state.endsAt) return { ok: false, reason: "time_up", message: "Time's up." };
  if (player.lockedUntil > now) return { ok: false, reason: "locked", message: "Wait a moment after a wrong sum." };
  if (!isLine(tiles)) return { ok: false, reason: "not_a_line", message: "Pick 2–4 tiles in a straight line, with no gaps." };
  if (tiles.some((t) => state.owner[t])) return { ok: false, reason: "taken", message: "Someone got there first." };
  const sum = tiles.reduce((s, t) => s + state.board[t]!, 0);
  if (sum !== state.target) {
    const next = structuredClone(state);
    next.players.find((p) => p.id === playerId)!.lockedUntil = now + LOCKOUT_MS;
    next.version++;
    return { ok: false, reason: "wrong_sum", message: `That's ${sum}, not ${state.target}.`, state: next };
  }

  const next = structuredClone(state);
  const points = POINTS[tiles.length]!;
  for (const t of tiles) next.owner[t] = playerId;
  const p = next.players.find((x) => x.id === playerId)!;
  p.score += points;
  p.claims++;
  p.seenAt = now;
  next.claims.push({ player: playerId, tiles: [...tiles].sort((a, b) => a - b), sum, at: now });
  next.target = pickTarget(next.board, next.owner, next.seed + next.claims.length * 7919, state.target);
  if (next.target == null) {
    next.phase = "finished";
    next.endsAt = now;
  }
  next.version++;
  return { ok: true, state: next, points };
}

export function newGame(code: string, host: { id: string; name: string }, now: number, seed: number): GameState {
  return {
    code,
    phase: "lobby",
    hostId: host.id,
    players: [{ id: host.id, name: host.name, color: COLORS[0], score: 0, claims: 0, lockedUntil: 0, seenAt: now }],
    board: makeBoard(seed),
    owner: Array(SIZE * SIZE).fill(null),
    target: null,
    startedAt: null,
    endsAt: null,
    claims: [],
    seed,
    round: 1,
    version: 1,
  };
}

export function join(state: GameState, player: { id: string; name: string }, now: number): GameState | { error: string } {
  const existing = state.players.find((p) => p.id === player.id);
  const next = structuredClone(state);
  if (existing) {
    const p = next.players.find((x) => x.id === player.id)!;
    p.seenAt = now;
    if (player.name) p.name = player.name;
    next.version++;
    return next;
  }
  if (state.players.length >= MAX_PLAYERS) return { error: "This room is full (8 players)." };
  if (state.phase === "playing") return { error: "This game has started. Wait for the rematch." };
  const used = new Set(state.players.map((p) => p.color));
  next.players.push({ id: player.id, name: player.name, color: COLORS.find((c) => !used.has(c)) ?? COLORS[0], score: 0, claims: 0, lockedUntil: 0, seenAt: now });
  next.version++;
  return next;
}

/** Starts a game, or a rematch with a new board: scores reset, players stay. */
export function start(state: GameState, by: string, now: number, seed: number): GameState | { error: string } {
  if (by !== state.hostId) return { error: "Only the host can start." };
  if (state.phase === "playing") return { error: "Already playing." };
  const next = structuredClone(state);
  const isRematch = state.phase === "finished";
  next.board = isRematch ? makeBoard(seed) : state.board;
  next.seed = isRematch ? seed : state.seed;
  next.round = isRematch ? state.round + 1 : state.round;
  next.owner = Array(SIZE * SIZE).fill(null);
  next.claims = [];
  for (const p of next.players) {
    p.score = 0;
    p.claims = 0;
    p.lockedUntil = 0;
  }
  next.phase = "playing";
  next.startedAt = now;
  next.endsAt = now + GAME_SECONDS * 1000;
  next.target = pickTarget(next.board, next.owner, next.seed, null);
  next.version++;
  return next;
}

/** Ends the game if its time is up. Anyone can trigger this; the clock is the server's. */
export function tick(state: GameState, now: number): GameState | null {
  if (state.phase !== "playing" || state.endsAt == null || now < state.endsAt) return null;
  const next = structuredClone(state);
  next.phase = "finished";
  next.version++;
  return next;
}

export function leave(state: GameState, playerId: string): GameState {
  const next = structuredClone(state);
  if (state.phase === "lobby") next.players = next.players.filter((p) => p.id !== playerId);
  if (next.hostId === playerId && next.players.length) next.hostId = next.players.find((p) => p.id !== playerId)?.id ?? next.players[0]!.id;
  next.version++;
  return next;
}

export function standings(state: GameState) {
  return [...state.players].sort((a, b) => b.score - a.score || b.claims - a.claims || a.name.localeCompare(b.name));
}
