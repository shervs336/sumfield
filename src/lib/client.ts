"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameState } from "@/game/engine";

export interface Seat {
  playerId: string;
  token: string;
  name: string;
}

const seatKey = (code: string) => `sumfield:seat:${code}`;

export function loadSeat(code: string): Seat | null {
  try {
    const raw = localStorage.getItem(seatKey(code));
    return raw ? (JSON.parse(raw) as Seat) : null;
  } catch {
    return null;
  }
}
export function saveSeat(code: string, seat: Seat) {
  try {
    localStorage.setItem(seatKey(code), JSON.stringify(seat));
    localStorage.setItem("sumfield:name", seat.name);
  } catch {}
}
export function lastName(): string {
  try {
    return localStorage.getItem("sumfield:name") ?? "";
  } catch {
    return "";
  }
}

export async function api<T = Record<string, unknown>>(path: string, body?: unknown, seat?: Seat | null): Promise<T & { now: number }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (seat) Object.assign(headers, { "x-player-id": seat.playerId, "x-player-token": seat.token });
  const res = await fetch(`/api/rooms/${path}`, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as T & { now: number; error?: string };
  if (!res.ok) throw Object.assign(new Error(json.error ?? `Request failed (${res.status})`), { status: res.status });
  return json;
}

export type Link = "connecting" | "live" | "polling";

/**
 * The room's state, kept current over Supabase Realtime when it's configured, otherwise over
 * Server-Sent Events. Any update older than the one shown is ignored (version numbers), and if
 * nothing arrives for a while the hook polls, so a dropped connection only slows things down.
 */
export function useRoom(code: string, initial: GameState | null) {
  const [state, setState] = useState<GameState | null>(initial);
  const [link, setLink] = useState<Link>("connecting");
  const offset = useRef(0); // server time minus local time
  const last = useRef(0);

  const accept = useCallback((s: GameState, serverNow?: number) => {
    if (serverNow) offset.current = serverNow - Date.now();
    last.current = Date.now();
    setState((cur) => (!cur || s.version >= cur.version ? s : cur));
  }, []);

  useEffect(() => {
    let closed = false;
    let cleanup = () => {};
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (url && key) {
      void import("@supabase/supabase-js").then(({ createClient }) => {
        if (closed) return;
        const sb = createClient(url, key, { auth: { persistSession: false } });
        const channel = sb
          .channel(`sumfield:${code}`)
          .on("broadcast", { event: "state" }, ({ payload }) => accept((payload as { state: GameState }).state))
          .subscribe((status) => setLink(status === "SUBSCRIBED" ? "live" : "connecting"));
        cleanup = () => void sb.removeChannel(channel);
      });
    } else {
      const es = new EventSource(`/api/rooms/${code}/events`);
      es.addEventListener("state", (e) => {
        const data = JSON.parse((e as MessageEvent).data) as { state: GameState; now: number };
        accept(data.state, data.now);
        setLink("live");
      });
      es.onerror = () => setLink("connecting");
      cleanup = () => es.close();
    }
    // Safety net: if no update for 6 s, fetch the latest.
    const poll = setInterval(async () => {
      if (Date.now() - last.current < 6000) return;
      try {
        const r = await api<{ state: GameState }>(code);
        accept(r.state, r.now);
        setLink((l) => (l === "live" ? l : "polling"));
      } catch {}
    }, 3000);
    const onVisible = () => document.visibilityState === "visible" && api<{ state: GameState }>(code).then((r) => accept(r.state, r.now)).catch(() => {});
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      closed = true;
      cleanup();
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [code, accept]);

  const serverNow = useCallback(() => Date.now() + offset.current, []);
  return { state, accept, link, serverNow };
}

// ---------- Sound (synthesized, no files) ----------

let ctx: AudioContext | null = null;
export function sound(kind: "select" | "claim" | "other" | "wrong" | "end", muted: boolean) {
  if (muted || typeof window === "undefined") return;
  try {
    ctx ??= new AudioContext();
    const notes: Record<typeof kind, [number, number][]> = {
      select: [[660, 0.04]],
      claim: [
        [523, 0.07],
        [784, 0.12],
      ],
      other: [[392, 0.08]],
      wrong: [
        [220, 0.09],
        [180, 0.12],
      ],
      end: [
        [523, 0.1],
        [659, 0.1],
        [784, 0.18],
      ],
    };
    let t = ctx.currentTime;
    for (const [freq, dur] of notes[kind]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === "wrong" ? "square" : "triangle";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(kind === "select" ? 0.05 : 0.12, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
      t += dur * 0.85;
    }
  } catch {}
}
