import { getDb, type Db } from "./db";
import { subscribe } from "./realtime";
import { claimTiles, createRoom, GameError, getRoom, joinRoom, leaveRoom, startGame, sweepRooms, tickRoom, type Deps, type Seat } from "./rooms";

const CODE = /^[A-Z2-9]{6}$/;
const createdByIp = new Map<string, number[]>();

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

function seatOf(req: Request): Partial<Seat> {
  return { playerId: req.headers.get("x-player-id") ?? undefined, token: req.headers.get("x-player-token") ?? undefined };
}

/** Routes /api/rooms/* to the room service. Exported with injectable deps so tests can call it directly. */
export async function handle(req: Request, path: string[], depsOverride?: Partial<Deps> & { db?: Db }): Promise<Response> {
  const deps: Deps = { db: depsOverride?.db ?? (await getDb()), ...depsOverride };
  const now = (deps.now ?? Date.now)();
  try {
    const [code, action] = path;
    const body = req.method === "POST" ? ((await req.json().catch(() => ({}))) as Record<string, unknown>) : {};

    if (req.method === "POST" && !code) {
      const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
      const recent = (createdByIp.get(ip) ?? []).filter((t) => now - t < 3_600_000);
      if (recent.length >= 30) throw new GameError(429, "That's a lot of rooms. Try again in a while.");
      createdByIp.set(ip, [...recent, now]);
      const r = await createRoom(deps, String(body.name ?? ""));
      return json({ code: r.code, seat: r.seat, state: r.state, now }, 201);
    }
    if (!code || !CODE.test(code)) throw new GameError(404, "No room with that code.");

    if (req.method === "GET" && !action) return json({ state: await getRoom(deps, code), now });
    if (req.method === "GET" && action === "events") return events(deps, code);
    if (req.method !== "POST") throw new GameError(405, "Method not allowed.");

    switch (action) {
      case "join": {
        const existing = typeof body.playerId === "string" && typeof body.token === "string" ? { playerId: body.playerId, token: body.token } : undefined;
        const r = await joinRoom(deps, code, String(body.name ?? ""), existing);
        return json({ seat: r.seat, state: r.state, now });
      }
      case "start":
        return json({ state: await startGame(deps, code, seatOf(req)), now });
      case "claim": {
        const r = await claimTiles(deps, code, seatOf(req), body.tiles);
        const { result } = r;
        return json(result.ok ? { ok: true, points: result.points, state: r.state, now } : { ok: false, reason: result.reason, message: result.message, state: r.state, now });
      }
      case "leave":
        return json({ state: await leaveRoom(deps, code, seatOf(req)), now });
      case "tick":
        return json({ state: await tickRoom(deps, code), now });
      default:
        throw new GameError(404, "Not found.");
    }
  } catch (e) {
    if (e instanceof GameError) return json({ error: e.message, reason: e.reason }, e.status);
    console.log(JSON.stringify({ level: "error", where: "rooms", error: String(e).slice(0, 300) }));
    return json({ error: "Something went wrong. Try again." }, 500);
  }
}

/**
 * Server-Sent Events: the local-development transport (and a fallback). Sends the current
 * state, then every new one, plus a heartbeat so proxies keep the connection open.
 */
async function events(deps: Deps, code: string) {
  const first = await getRoom(deps, code);
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (s: unknown) => controller.enqueue(enc.encode(`event: state\ndata: ${JSON.stringify({ state: s, now: Date.now() })}\n\n`));
      send(first);
      const off = subscribe(code, send);
      const beat = setInterval(() => controller.enqueue(enc.encode(`: ping\n\n`)), 15_000);
      cleanup = () => {
        off();
        clearInterval(beat);
      };
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" } });
}

export async function cron(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return json({ error: "Not found." }, 404);
  return json({ deleted: await sweepRooms(await getDb()) });
}
