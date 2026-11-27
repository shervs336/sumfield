import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allLines, GAME_SECONDS, type GameState } from "../src/game/engine";
import { createPglite, type Db } from "../src/server/db";
import { handle } from "../src/server/http";
import { publish, subscribe } from "../src/server/realtime";

let db: Db;
let clock = 1_800_000_000_000;
const published: GameState[] = [];
const deps = () => ({ db, now: () => clock, publish: async (s: GameState) => void published.push(s) });

const call = async (method: string, path: string, body?: unknown, seat?: { playerId: string; token: string }) => {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (seat) Object.assign(headers, { "x-player-id": seat.playerId, "x-player-token": seat.token });
  const res = await handle(new Request(`http://t.local/api/rooms/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), path.split("/").filter(Boolean), deps());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose JSON in assertions
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};

async function room() {
  const created = await call("POST", "", { name: "Ada" });
  const code = created.body.code as string;
  const host = created.body.seat as { playerId: string; token: string };
  const joined = await call("POST", `${code}/join`, { name: "Lin" });
  return { code, host, guest: joined.body.seat as { playerId: string; token: string } };
}
const solution = (s: GameState) => allLines(s.board, s.owner).find((l) => l.sum === s.target)!;

beforeAll(async () => {
  db = await createPglite();
});
afterAll(() => db.close());

describe("rooms", () => {
  it("creates a room with a readable 6-character code and a private seat token", async () => {
    const r = await call("POST", "", { name: "  Ada  " });
    expect(r.status).toBe(201);
    expect(r.body.code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    expect(r.body.state.players[0].name).toBe("Ada");
    // The broadcast state never contains anyone's token.
    expect(JSON.stringify(r.body.state)).not.toContain(r.body.seat.token);
    const [seat] = await db.query<{ token_hash: string }>("select token_hash from sumfield.seats where code = $1", [r.body.code]);
    expect(seat!.token_hash).not.toBe(r.body.seat.token);
  });

  it("validates names and codes", async () => {
    expect((await call("POST", "", { name: "   " })).status).toBe(422);
    expect((await call("POST", "", { name: "<script>" })).body.state?.players[0].name ?? "").not.toContain("<");
    expect((await call("GET", "NOPE!!")).status).toBe(404);
    expect((await call("GET", "ZZZZZZ")).status).toBe(404);
  });

  it("lets a player rejoin with their seat, and rejects a forged one", async () => {
    const { code, guest } = await room();
    const again = await call("POST", `${code}/join`, { name: "Lin 2", ...guest });
    expect(again.status).toBe(200);
    expect(again.body.state.players).toHaveLength(2);
    expect(again.body.state.players[1].name).toBe("Lin 2");
    const forged = await call("POST", `${code}/join`, { name: "X", playerId: guest.playerId, token: "wrong" });
    expect(forged.status).toBe(401);
  });

  it("needs a valid seat to act, and only the host can start", async () => {
    const { code, guest } = await room();
    expect((await call("POST", `${code}/start`)).status).toBe(401);
    expect((await call("POST", `${code}/start`, {}, { playerId: guest.playerId, token: "nope" })).status).toBe(401);
    expect((await call("POST", `${code}/start`, {}, guest)).status).toBe(409);
  });
});

describe("play", () => {
  it("broadcasts every change and applies claims with authority", async () => {
    const { code, host, guest } = await room();
    published.length = 0;
    const started = await call("POST", `${code}/start`, {}, host);
    expect(started.body.state.phase).toBe("playing");
    expect(published.at(-1)!.phase).toBe("playing");
    const line = solution(started.body.state);
    clock += 50;
    const won = await call("POST", `${code}/claim`, { tiles: line.tiles }, guest);
    expect(won.body).toMatchObject({ ok: true });
    expect(published.at(-1)!.version).toBe(won.body.state.version);
    expect(line.tiles.every((t: number) => won.body.state.owner[t] === guest.playerId)).toBe(true);
  });

  it("settles a race: two simultaneous claims on the same tiles, exactly one wins", async () => {
    const { code, host, guest } = await room();
    const started = await call("POST", `${code}/start`, {}, host);
    const line = solution(started.body.state);
    clock += 50;
    const [a, b] = await Promise.all([call("POST", `${code}/claim`, { tiles: line.tiles }, host), call("POST", `${code}/claim`, { tiles: line.tiles }, guest)]);
    const oks = [a.body.ok, b.body.ok];
    expect(oks.filter(Boolean)).toHaveLength(1);
    expect([a.body.reason, b.body.reason].filter(Boolean)).toEqual(["taken"]);
    const final = await call("GET", code);
    expect(final.body.state.claims).toHaveLength(1);
  });

  it("rejects a wrong sum and locks the player out; rate-limits rapid submits", async () => {
    const { code, host, guest } = await room();
    const s = (await call("POST", `${code}/start`, {}, host)).body.state as GameState;
    const wrong = allLines(s.board, s.owner).find((l) => l.sum !== s.target)!;
    clock += 50;
    const r = await call("POST", `${code}/claim`, { tiles: wrong.tiles }, guest);
    expect(r.body).toMatchObject({ ok: false, reason: "wrong_sum" });
    expect(r.body.state.players.find((p: { id: string }) => p.id === guest.playerId).lockedUntil).toBeGreaterThan(clock);
    const spam = await call("POST", `${code}/claim`, { tiles: wrong.tiles }, guest);
    expect([429, 200]).toContain(spam.status); // 429 within 150 ms, else the game lockout answers
    if (spam.status === 200) expect(spam.body.reason).toBe("locked");
    expect((await call("POST", `${code}/claim`, { tiles: "all" }, host)).status).toBe(422);
  });

  it("ends on the server's clock and allows a rematch", async () => {
    const { code, host } = await room();
    await call("POST", `${code}/start`, {}, host);
    clock += GAME_SECONDS * 1000;
    const read = await call("GET", code);
    expect(read.body.state.phase).toBe("finished");
    const late = await call("POST", `${code}/claim`, { tiles: [0, 1] }, host);
    expect(late.body.ok).toBe(false);
    const rematch = await call("POST", `${code}/start`, {}, host);
    expect(rematch.body.state).toMatchObject({ phase: "playing", round: 2 });
  });

  it("refuses joins once a game is running", async () => {
    const { code, host } = await room();
    await call("POST", `${code}/start`, {}, host);
    expect((await call("POST", `${code}/join`, { name: "Late" })).status).toBe(409);
  });
});

describe("realtime", () => {
  it("delivers published states to local subscribers (the SSE transport)", async () => {
    const got: number[] = [];
    const off = subscribe("ROOMXX", (s) => got.push(s.version));
    await publish({ code: "ROOMXX", version: 7 } as GameState, async () => new Response(null));
    off();
    await publish({ code: "ROOMXX", version: 8 } as GameState, async () => new Response(null));
    expect(got).toEqual([7]);
  });

  it("broadcasts through Supabase with the secret key when configured", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
    const calls: { url: string; init: RequestInit }[] = [];
    await publish({ code: "ROOMYY", version: 3 } as GameState, (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(null, { status: 202 });
    }) as typeof fetch);
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;
    expect(calls[0]!.url).toBe("https://example.supabase.co/realtime/v1/api/broadcast");
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.messages[0]).toMatchObject({ topic: "sumfield:ROOMYY", event: "state", private: false });
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer sb_secret_test");
  });
});
