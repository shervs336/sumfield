import { describe, expect, it } from "vitest";
import { allLines, claim, GAME_SECONDS, isLine, join, leave, LOCKOUT_MS, makeBoard, MAX_PLAYERS, newGame, pickTarget, SIZE, standings, start, tick, type GameState } from "../src/game/engine";

const T0 = 1_800_000_000_000;
const host = { id: "host", name: "Ada" };

function playing(seed = 42): GameState {
  let g = newGame("ABCDEF", host, T0, seed);
  g = join(g, { id: "p2", name: "Lin" }, T0) as GameState;
  return start(g, "host", T0, seed) as GameState;
}

/** A line on the board that adds up to the current target. */
function solution(g: GameState) {
  return allLines(g.board, g.owner).find((l) => l.sum === g.target)!;
}

describe("board", () => {
  it("is deterministic for a seed and only has digits 1–9", () => {
    expect(makeBoard(7)).toEqual(makeBoard(7));
    expect(makeBoard(7)).not.toEqual(makeBoard(8));
    expect(makeBoard(7).every((d) => d >= 1 && d <= 9)).toBe(true);
    expect(makeBoard(7)).toHaveLength(SIZE * SIZE);
  });

  it("recognises straight, gap-free lines of 2–4 tiles", () => {
    expect(isLine([0, 1])).toBe(true);
    expect(isLine([3, 2, 1, 0])).toBe(true); // any order
    expect(isLine([0, 6, 12])).toBe(true); // a column
    expect(isLine([0, 2])).toBe(false); // gap
    expect(isLine([5, 6])).toBe(false); // wraps a row end
    expect(isLine([0, 7])).toBe(false); // diagonal
    expect(isLine([0])).toBe(false);
    expect(isLine([0, 1, 2, 3, 4])).toBe(false); // too long
    expect(isLine([0, 0])).toBe(false);
    expect(isLine([-1, 0])).toBe(false);
    expect(isLine([35, 36])).toBe(false);
  });

  it("always picks a target that some line on the board makes", () => {
    for (let seed = 1; seed < 200; seed++) {
      const board = makeBoard(seed);
      const owner = Array(SIZE * SIZE).fill(null);
      const t = pickTarget(board, owner, seed, null)!;
      expect(allLines(board, owner).some((l) => l.sum === t)).toBe(true);
    }
  });

  it("never repeats the previous target when there's a choice", () => {
    const board = makeBoard(3);
    const owner = Array(SIZE * SIZE).fill(null);
    for (let s = 0; s < 50; s++) {
      const prev = pickTarget(board, owner, s, null)!;
      expect(pickTarget(board, owner, s + 1, prev)).not.toBe(prev);
    }
  });
});

describe("lobby", () => {
  it("assigns distinct colours and caps the room at 8", () => {
    let g = newGame("ABCDEF", host, T0, 1);
    for (let i = 2; i <= MAX_PLAYERS; i++) g = join(g, { id: `p${i}`, name: `P${i}` }, T0) as GameState;
    expect(new Set(g.players.map((p) => p.color)).size).toBe(MAX_PLAYERS);
    expect(join(g, { id: "late", name: "Late" }, T0)).toEqual({ error: "This room is full (8 players)." });
  });

  it("lets a returning player rejoin without a duplicate", () => {
    const g = join(newGame("ABCDEF", host, T0, 1), { id: "host", name: "Ada L" }, T0 + 5) as GameState;
    expect(g.players).toHaveLength(1);
    expect(g.players[0]!.name).toBe("Ada L");
  });

  it("only lets the host start, and hands the host role on if they leave", () => {
    let g = join(newGame("ABCDEF", host, T0, 1), { id: "p2", name: "Lin" }, T0) as GameState;
    expect(start(g, "p2", T0, 1)).toEqual({ error: "Only the host can start." });
    g = leave(g, "host");
    expect(g.hostId).toBe("p2");
    expect(g.players.map((p) => p.id)).toEqual(["p2"]);
  });

  it("doesn't let new players join mid-game", () => {
    expect(join(playing(), { id: "x", name: "X" }, T0 + 1)).toEqual({ error: "This game has started. Wait for the rematch." });
  });
});

describe("claims", () => {
  it("awards the tiles and points, and moves to a new target", () => {
    const g = playing();
    const line = solution(g);
    const r = claim(g, "p2", line.tiles, T0 + 1000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.points).toBe({ 2: 2, 3: 3, 4: 5 }[line.tiles.length]);
    expect(line.tiles.every((t) => r.state.owner[t] === "p2")).toBe(true);
    expect(r.state.players.find((p) => p.id === "p2")!.score).toBe(r.points);
    expect(r.state.target).not.toBe(g.target);
    expect(r.state.version).toBe(g.version + 1);
    // The original state is untouched (pure function).
    expect(g.owner.every((o) => o === null)).toBe(true);
  });

  it("resolves a race: the second claim on the same tiles loses", () => {
    const g = playing();
    const line = solution(g);
    const first = claim(g, "host", line.tiles, T0 + 1000);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = claim(first.state, "p2", line.tiles, T0 + 1001);
    expect(second).toMatchObject({ ok: false, reason: "taken" });
  });

  it("locks a player out briefly after a wrong sum", () => {
    const g = playing();
    const wrong = allLines(g.board, g.owner).find((l) => l.sum !== g.target)!;
    const r = claim(g, "p2", wrong.tiles, T0 + 1000);
    expect(r).toMatchObject({ ok: false, reason: "wrong_sum" });
    const locked = (r as { state: GameState }).state;
    expect(claim(locked, "p2", solution(locked).tiles, T0 + 1500)).toMatchObject({ ok: false, reason: "locked" });
    expect(claim(locked, "p2", solution(locked).tiles, T0 + 1000 + LOCKOUT_MS).ok).toBe(true);
  });

  it("rejects malformed claims, outsiders and claims after time", () => {
    const g = playing();
    expect(claim(g, "p2", [0, 2], T0)).toMatchObject({ ok: false, reason: "not_a_line" });
    expect(claim(g, "stranger", solution(g).tiles, T0)).toMatchObject({ ok: false, reason: "not_in_game" });
    expect(claim(g, "p2", solution(g).tiles, T0 + GAME_SECONDS * 1000)).toMatchObject({ ok: false, reason: "time_up" });
    expect(claim(newGame("X", host, T0, 1), "host", [0, 1], T0)).toMatchObject({ ok: false, reason: "not_playing" });
  });

  it("can be played to the end: the game finishes when no target is left", () => {
    let g = playing(11);
    let now = T0;
    let guard = 0;
    while (g.phase === "playing" && guard++ < 200) {
      const r = claim(g, guard % 2 ? "host" : "p2", solution(g).tiles, (now += 100));
      expect(r.ok).toBe(true);
      if (r.ok) g = r.state;
    }
    expect(g.phase).toBe("finished");
    expect(allLines(g.board, g.owner).length).toBe(0);
    const total = g.players.reduce((s, p) => s + p.score, 0);
    expect(total).toBe(g.claims.reduce((s, c) => s + ({ 2: 2, 3: 3, 4: 5 } as Record<number, number>)[c.tiles.length]!, 0));
  });
});

describe("clock and rematch", () => {
  it("ends the game when time is up, not before", () => {
    const g = playing();
    expect(tick(g, T0 + GAME_SECONDS * 1000 - 1)).toBeNull();
    expect(tick(g, T0 + GAME_SECONDS * 1000)!.phase).toBe("finished");
  });

  it("starts a rematch on a new board with scores reset", () => {
    let g = playing();
    const r = claim(g, "p2", solution(g).tiles, T0 + 10);
    if (!r.ok) throw new Error("expected ok");
    g = tick(r.state, T0 + GAME_SECONDS * 1000)!;
    const again = start(g, "host", T0 + 200_000, 999) as GameState;
    expect(again.phase).toBe("playing");
    expect(again.round).toBe(2);
    expect(again.board).not.toEqual(g.board);
    expect(again.players.every((p) => p.score === 0)).toBe(true);
    expect(again.owner.every((o) => o === null)).toBe(true);
  });

  it("ranks by score, then by claims", () => {
    const g = playing();
    g.players[0]!.score = 5;
    g.players[1]!.score = 5;
    g.players[1]!.claims = 2;
    expect(standings(g).map((p) => p.id)).toEqual(["p2", "host"]);
  });
});
