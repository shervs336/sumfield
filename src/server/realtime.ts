import { EventEmitter } from "node:events";
import type { GameState } from "@/game/engine";

/**
 * Pushes every new room state to the room's players.
 * - In production: Supabase Realtime broadcast, sent from the server with the secret key, so
 *   only the server can publish. Clients subscribe with the public key and can only listen.
 * - Always: an in-process event bus, which feeds the Server-Sent Events fallback used in local
 *   development and tests (one process, no Supabase needed).
 */
const bus = new EventEmitter();
bus.setMaxListeners(1000);

export const topic = (code: string) => `sumfield:${code}`;

export function subscribe(code: string, fn: (s: GameState) => void) {
  bus.on(code, fn);
  return () => bus.off(code, fn);
}

export async function publish(state: GameState, fetchImpl: typeof fetch = fetch) {
  bus.emit(state.code, state);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return;
  try {
    const res = await fetchImpl(`${url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ topic: topic(state.code), event: "state", payload: { state }, private: false }] }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.log(JSON.stringify({ level: "warn", where: "broadcast", status: res.status }));
  } catch (e) {
    // Clients also poll when they hear nothing, so a missed broadcast only delays an update.
    console.log(JSON.stringify({ level: "warn", where: "broadcast", error: String(e).slice(0, 200) }));
  }
}
