"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import type { GameState } from "@/game/engine";
import { api, lastName, saveSeat } from "@/lib/client";

const subscribeNoop = () => () => {};

export function Start() {
  const router = useRouter();
  const savedName = useSyncExternalStore(subscribeNoop, lastName, () => "");
  const [name, setName] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = name ?? savedName;

  const create = async () => {
    setError(null);
    setBusy(true);
    try {
      const r = await api<{ code: string; seat: { playerId: string; token: string }; state: GameState }>("", { name: shown });
      saveSeat(r.code, { ...r.seat, name: shown.trim() });
      router.push(`/r/${r.code}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="mt-8 max-w-md space-y-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <label htmlFor="name" className="sr-only">
          Your name
        </label>
        <input
          id="name"
          value={shown}
          onChange={(e) => setName(e.target.value)}
          maxLength={16}
          required
          placeholder="Your name"
          autoComplete="nickname"
          className="min-w-0 flex-1 rounded-2xl border border-line bg-surface px-4 py-3 text-base outline-none focus:border-accent"
        />
        <button disabled={busy || !shown.trim()} className="rounded-2xl bg-accent px-6 py-3 font-display text-base font-bold text-accent-ink transition hover:brightness-105 active:translate-y-px disabled:opacity-50">
          {busy ? "Creating…" : "Create a room"}
        </button>
      </form>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const c = code.trim().toUpperCase();
          if (/^[A-Z2-9]{6}$/.test(c)) router.push(`/r/${c}`);
          else setError("Room codes are 6 letters and numbers.");
        }}
        className="flex gap-2"
      >
        <label htmlFor="code" className="sr-only">
          Room code
        </label>
        <input
          id="code"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          maxLength={6}
          placeholder="Have a code?"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-2xl border border-line bg-surface px-4 py-2.5 font-mono tracking-[0.2em] outline-none focus:border-accent"
        />
        <button className="rounded-2xl border border-line-strong px-5 py-2.5 font-medium transition hover:border-ink">Join</button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
