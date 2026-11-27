"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isLine, MAX_PLAYERS, SIZE, standings, type GameState, type Player } from "@/game/engine";
import { api, lastName, loadSeat, saveSeat, sound, useRoom, type Seat } from "@/lib/client";
import { Header } from "./chrome";

const subscribeNoop = () => () => {};
const useClient = () => useSyncExternalStore(subscribeNoop, () => true, () => false);

export function Game({ code }: { code: string }) {
  const ready = useClient();
  const [seat, setSeat] = useState<Seat | null>(null);
  const [seatChecked, setSeatChecked] = useState(false);
  const { state, accept, link, serverNow } = useRoom(code, null);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);

  // Restore this browser's seat (and mute setting) once on the client.
  useEffect(() => {
    const saved = loadSeat(code);
    let mute = false;
    try {
      mute = localStorage.getItem("sumfield:muted") === "1";
    } catch {}
    queueMicrotask(() => {
      setSeat(saved);
      setMuted(mute);
      setSeatChecked(true);
    });
    if (saved) {
      // Rejoin quietly: refreshes the seat and the name, and fails if the seat is gone.
      api<{ state: GameState }>(`${code}/join`, { name: saved.name, playerId: saved.playerId, token: saved.token })
        .then((r) => accept(r.state, r.now))
        .catch((e: Error & { status?: number }) => {
          if (e.status === 401 || e.status === 404) setSeat(null);
          if (e.status === 404) setError(e.message);
        });
    }
  }, [code, accept]);

  const me = state?.players.find((p) => p.id === seat?.playerId) ?? null;
  const toggleMute = () => {
    setMuted((m) => {
      try {
        localStorage.setItem("sumfield:muted", m ? "0" : "1");
      } catch {}
      return !m;
    });
  };

  return (
    <>
      <Header>
        {state && (
          <span className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs text-muted" title={link === "live" ? "Connected in real time" : "Reconnecting"}>
            <span className={`size-2 rounded-full ${link === "live" ? "bg-ok" : "animate-pulse bg-[#c48a00]"}`} aria-hidden />
            {link === "live" ? "Live" : link === "polling" ? "Catching up" : "Connecting"}
          </span>
        )}
        <button type="button" onClick={toggleMute} aria-pressed={muted} aria-label={muted ? "Turn sound on" : "Mute sound"} className="grid size-9 place-items-center rounded-full border border-line text-muted transition hover:text-ink">
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M11 5 6 9H3v6h3l5 4V5Z" />
            {muted ? <path d="m22 9-6 6M16 9l6 6" /> : <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />}
          </svg>
        </button>
      </Header>
      <main className="mx-auto max-w-5xl px-4 pb-16 sm:px-6">
        {error && !state ? (
          <Problem text={error} />
        ) : !ready || !seatChecked || !state ? (
          <div className="mx-auto mt-16 h-72 max-w-md animate-pulse rounded-3xl bg-surface-2" aria-label="Loading the room" />
        ) : !me ? (
          <JoinForm code={code} state={state} onJoined={(s, st, now) => (setSeat(s), accept(st, now))} />
        ) : state.phase === "lobby" ? (
          <Lobby code={code} state={state} me={me} seat={seat!} accept={accept} />
        ) : (
          <Play code={code} state={state} me={me} seat={seat!} accept={accept} serverNow={serverNow} muted={muted} />
        )}
      </main>
    </>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <div className="mx-auto mt-16 max-w-md rounded-3xl border border-line bg-surface p-8 text-center">
      <p className="font-display text-2xl font-bold">{text}</p>
      <Link href="/" className="mt-4 inline-block rounded-2xl bg-accent px-5 py-2.5 font-medium text-accent-ink">
        Start a new room
      </Link>
    </div>
  );
}

function JoinForm({ code, state, onJoined }: { code: string; state: GameState; onJoined: (s: Seat, st: GameState, now: number) => void }) {
  const [name, setName] = useState(() => (typeof window === "undefined" ? "" : lastName()));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const full = state.players.length >= MAX_PLAYERS;
  const running = state.phase === "playing";
  return (
    <div className="mx-auto mt-12 max-w-md rounded-3xl border border-line bg-surface p-6 sm:p-8">
      <p className="font-mono text-xs uppercase tracking-[0.16em] text-muted">Room {code}</p>
      <h1 className="mt-2 font-display text-3xl font-extrabold">
        {running ? "A game is on" : `Join ${state.players.find((p) => p.id === state.hostId)?.name ?? "the"}’s room`}
      </h1>
      <p className="mt-2 text-sm text-muted">
        {running ? "You can join when this round ends." : `${state.players.length} of ${MAX_PLAYERS} players so far.`}
      </p>
      <form
        className="mt-6 flex flex-col gap-2 sm:flex-row"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await api<{ seat: { playerId: string; token: string }; state: GameState }>(`${code}/join`, { name });
            const s = { ...r.seat, name: name.trim() };
            saveSeat(code, s);
            onJoined(s, r.state, r.now);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label htmlFor="join-name" className="sr-only">
          Your name
        </label>
        <input id="join-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={16} required placeholder="Your name" autoComplete="nickname" className="min-w-0 flex-1 rounded-2xl border border-line bg-bg px-4 py-3 outline-none focus:border-accent" />
        <button disabled={busy || full || running || !name.trim()} className="rounded-2xl bg-accent px-6 py-3 font-display font-bold text-accent-ink disabled:opacity-50">
          {busy ? "Joining…" : "Join"}
        </button>
      </form>
      {(error || full) && (
        <p role="alert" className="mt-3 text-sm text-bad">
          {error ?? "This room is full."}
        </p>
      )}
    </div>
  );
}

function Lobby({ code, state, me, seat, accept }: { code: string; state: GameState; me: Player; seat: Seat; accept: (s: GameState, now?: number) => void }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const isHost = state.hostId === me.id;
  const link = typeof window === "undefined" ? "" : `${window.location.origin}/r/${code}`;
  return (
    <div className="mx-auto mt-8 grid max-w-3xl grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="rounded-3xl border border-line bg-surface p-6 sm:p-8" aria-label="Invite">
        <p className="text-sm text-muted">Room code</p>
        <p className="mt-1 font-mono text-5xl font-semibold tracking-[0.18em]" data-testid="room-code">
          {code}
        </p>
        <button
          type="button"
          onClick={async () => {
            try {
              if (navigator.share) await navigator.share({ title: "Play Sumfield with me", url: link });
              else {
                await navigator.clipboard.writeText(link);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }
            } catch {}
          }}
          className="mt-5 w-full rounded-2xl border border-line-strong px-4 py-3 font-medium transition hover:border-ink"
        >
          {copied ? "Link copied" : "Share the invite link"}
        </button>
        <p className="mt-3 break-all font-mono text-xs text-muted">{link}</p>
      </section>
      <section className="rounded-3xl border border-line bg-surface p-6 sm:p-8" aria-label="Players">
        <div className="flex items-baseline justify-between">
          <h1 className="font-display text-2xl font-bold">Players</h1>
          <span className="text-sm text-muted tabular">
            {state.players.length}/{MAX_PLAYERS}
          </span>
        </div>
        <ul className="mt-4 space-y-2">
          {state.players.map((p) => (
            <li key={p.id} className="pop flex items-center gap-3">
              <span className="size-4 rounded-md" style={{ background: p.color }} aria-hidden />
              <span className="font-medium">{p.name}</span>
              {p.id === state.hostId && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">host</span>}
              {p.id === me.id && <span className="text-xs text-muted">(you)</span>}
            </li>
          ))}
        </ul>
        {isHost ? (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api<{ state: GameState }>(`${code}/start`, {}, seat);
                accept(r.state, r.now);
              } finally {
                setBusy(false);
              }
            }}
            className="mt-6 w-full rounded-2xl bg-accent px-4 py-3.5 font-display text-lg font-bold text-accent-ink transition hover:brightness-105 disabled:opacity-60"
          >
            {state.players.length === 1 ? "Start a solo practice" : `Start with ${state.players.length} players`}
          </button>
        ) : (
          <p className="mt-6 rounded-2xl bg-surface-2 px-4 py-3 text-center text-sm text-muted">Waiting for {state.players.find((p) => p.id === state.hostId)?.name} to start…</p>
        )}
      </section>
    </div>
  );
}

function Play({
  code,
  state,
  me,
  seat,
  accept,
  serverNow,
  muted,
}: {
  code: string;
  state: GameState;
  me: Player;
  seat: Seat;
  accept: (s: GameState, now?: number) => void;
  serverNow: () => number;
  muted: boolean;
}) {
  const [picked, setPicked] = useState<number[]>([]);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "bad" | "info"; id: number } | null>(null);
  const [shake, setShake] = useState(0);
  const [clock, setClock] = useState(0);
  const [focus, setFocus] = useState(0);
  const tileRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const lastClaims = useRef(state.claims.length);
  const fresh = useMemo(() => new Set(state.claims.at(-1)?.tiles ?? []), [state.claims]);
  const playing = state.phase === "playing";
  const remaining = Math.max(0, Math.ceil(((state.endsAt ?? 0) - clock) / 1000));
  const lockedFor = Math.max(0, me.lockedUntil - clock);
  const sum = picked.reduce((s, t) => s + state.board[t]!, 0);
  const byId = useMemo(() => new Map(state.players.map((p) => [p.id, p])), [state.players]);

  // Ticking clock, from the server's time.
  useEffect(() => {
    const id = setInterval(() => setClock(serverNow()), 250);
    queueMicrotask(() => setClock(serverNow()));
    return () => clearInterval(id);
  }, [serverNow]);

  // When the countdown hits zero, ask the server to close the game (it checks its own clock).
  useEffect(() => {
    if (playing && state.endsAt && clock >= state.endsAt) void api<{ state: GameState }>(`${code}/tick`, {}).then((r) => accept(r.state, r.now)).catch(() => {});
  }, [playing, clock, state.endsAt, code, accept]);

  // Announce other players' claims; a new board or a claim on a picked tile clears the pick.
  useEffect(() => {
    if (state.claims.length > lastClaims.current) {
      const c = state.claims.at(-1)!;
      if (c.player !== me.id) {
        const p = byId.get(c.player);
        sound("other", muted);
        queueMicrotask(() => setToast({ text: `${p?.name ?? "Someone"} made ${c.sum}`, tone: "info", id: Date.now() }));
      }
      queueMicrotask(() => setPicked((cur) => cur.filter((t) => !state.owner[t])));
    }
    if (state.claims.length < lastClaims.current) queueMicrotask(() => setPicked([]));
    lastClaims.current = state.claims.length;
  }, [state.claims, state.owner, me.id, muted, byId]);

  useEffect(() => {
    if (state.phase === "finished") sound("end", muted);
  }, [state.phase, muted]);

  async function submit(tiles: number[]) {
    try {
      const r = await api<{ ok: boolean; points?: number; message?: string; reason?: string; state: GameState }>(`${code}/claim`, { tiles }, seat);
      accept(r.state, r.now);
      if (r.ok) {
        sound("claim", muted);
        setToast({ text: `+${r.points} · ${tiles.map((t) => state.board[t]).join(" + ")} = ${state.target}`, tone: "ok", id: Date.now() });
      } else {
        sound("wrong", muted);
        setShake((n) => n + 1);
        setToast({ text: r.message ?? "Not that one.", tone: "bad", id: Date.now() });
      }
    } catch (e) {
      setToast({ text: (e as Error).message, tone: "bad", id: Date.now() });
    }
    setPicked([]);
  }

  function pick(i: number) {
    if (!playing || state.owner[i] || lockedFor > 0) return;
    sound("select", muted);
    const next = picked.includes(i) ? picked.filter((t) => t !== i) : [...picked, i];
    const valid = next.length === 1 || isLine(next);
    const chosen = valid ? next : [i];
    setPicked(chosen);
    const total = chosen.reduce((s, t) => s + state.board[t]!, 0);
    if (chosen.length >= 2 && isLine(chosen) && total === state.target) void submit(chosen);
    else if (chosen.length === 4 || total > (state.target ?? 0)) {
      // Can't become right by adding more: treat it as an attempt so a wrong guess costs something.
      if (chosen.length >= 2 && isLine(chosen)) void submit(chosen);
    }
  }

  function onKey(e: React.KeyboardEvent, i: number) {
    const r = Math.floor(i / SIZE);
    const c = i % SIZE;
    const move: Record<string, number> = { ArrowLeft: c > 0 ? i - 1 : i, ArrowRight: c < SIZE - 1 ? i + 1 : i, ArrowUp: r > 0 ? i - SIZE : i, ArrowDown: r < SIZE - 1 ? i + SIZE : i };
    if (e.key in move) {
      e.preventDefault();
      setFocus(move[e.key]!);
      tileRefs.current[move[e.key]!]?.focus();
    } else if (e.key === "Escape") setPicked([]);
  }

  const ranking = standings(state);
  const isHost = state.hostId === me.id;

  return (
    <div className="mt-2 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_280px] [&>*]:min-w-0">
      <section aria-label="Board" className="mx-auto w-full max-w-[560px]">
        <div className="flex items-end justify-between gap-4">
          <div>
            <div className="text-xs font-medium uppercase tracking-wide text-muted">{playing ? "Target" : "Game over"}</div>
            <div key={state.target ?? "end"} className="pop font-display text-7xl font-extrabold leading-none tabular" data-testid="target" aria-live="polite">
              {playing ? state.target : ranking[0]?.id === me.id ? "You win!" : `${ranking[0]?.name} wins`}
            </div>
          </div>
          <div className="text-right">
            <div className={`rounded-full px-3 py-1 font-mono text-lg tabular ${playing && remaining <= 10 ? "bg-bad text-white" : "bg-surface-2"}`} aria-label={`${remaining} seconds left`} data-testid="clock">
              {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}
            </div>
            <div className="mt-2 text-sm text-muted">
              You: <span className="font-display text-lg font-bold text-ink tabular" data-testid="my-score">{me.score}</span>
            </div>
          </div>
        </div>

        <div className="mt-3 h-7 text-sm" aria-live="polite">
          {lockedFor > 0 ? (
            <span className="text-bad">Locked for {Math.ceil(lockedFor / 1000)}s after a wrong sum</span>
          ) : picked.length > 0 ? (
            <span className="tabular">
              {picked.map((t) => state.board[t]).join(" + ")} = <strong className={sum > (state.target ?? 0) ? "text-bad" : ""}>{sum}</strong>
            </span>
          ) : toast ? (
            <span key={toast.id} className={`pop inline-block ${toast.tone === "ok" ? "font-semibold text-ok" : toast.tone === "bad" ? "text-bad" : "text-muted"}`}>
              {toast.text}
            </span>
          ) : (
            <span className="text-muted">{playing ? "Pick tiles in a line that add up to the target." : ""}</span>
          )}
        </div>

        <div key={shake} className={`${shake ? "shake" : ""} mt-1 grid grid-cols-6 gap-1.5 rounded-3xl bg-surface-2 p-2 sm:gap-2 sm:p-3 ${lockedFor > 0 ? "opacity-70" : ""}`} role="grid" aria-label="Number tiles">
          {Array.from({ length: SIZE }, (_, r) => (
            <div key={r} role="row" className="contents">
              {Array.from({ length: SIZE }, (_, c) => {
                const i = r * SIZE + c;
                const owner = state.owner[i] ? byId.get(state.owner[i]!) : null;
                return (
                  <div key={i} role="gridcell" className="contents">
                    <button
                      ref={(el) => {
                        tileRefs.current[i] = el;
                      }}
                      type="button"
                      tabIndex={i === focus ? 0 : -1}
                      onFocus={() => setFocus(i)}
                      onClick={() => pick(i)}
                      onKeyDown={(e) => onKey(e, i)}
                      disabled={!playing || !!owner}
                      data-selected={picked.includes(i)}
                      data-owned={!!owner}
                      data-fresh={fresh.has(i)}
                      data-testid={`tile-${i}`}
                      aria-pressed={picked.includes(i)}
                      aria-label={`Row ${r + 1}, column ${c + 1}: ${state.board[i]}${owner ? `, taken by ${owner.name}` : ""}`}
                      className="tile grid aspect-square place-items-center rounded-xl font-display text-2xl font-bold sm:rounded-2xl sm:text-3xl"
                      style={owner ? { background: owner.color, color: "#fff" } : undefined}
                    >
                      {state.board[i]}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <p className="mt-3 hidden text-center text-xs text-muted sm:block">Arrow keys move, Enter picks, Esc clears.</p>
      </section>

      <aside aria-label="Scores" className="space-y-4">
        <div className="rounded-3xl border border-line bg-surface p-5">
          <h2 className="font-display text-lg font-bold">Scores</h2>
          <ol className="mt-3 space-y-2">
            {ranking.map((p, i) => (
              <li key={p.id} className="flex items-center gap-3">
                <span className="w-4 text-right font-mono text-xs text-muted">{i + 1}</span>
                <span className="size-3.5 shrink-0 rounded" style={{ background: p.color }} aria-hidden />
                <span className={`min-w-0 flex-1 truncate ${p.id === me.id ? "font-semibold" : ""}`}>{p.name}</span>
                <span key={p.score} className="pop font-display text-lg font-bold tabular">
                  {p.score}
                </span>
              </li>
            ))}
          </ol>
        </div>
        {state.phase === "finished" && (
          <div className="pop rounded-3xl border border-line bg-surface p-5" data-testid="results">
            <p className="text-sm text-muted">Round {state.round} · {state.claims.length} lines made</p>
            {isHost ? (
              <button
                type="button"
                onClick={async () => {
                  const r = await api<{ state: GameState }>(`${code}/start`, {}, seat);
                  accept(r.state, r.now);
                }}
                className="mt-3 w-full rounded-2xl bg-accent px-4 py-3 font-display text-lg font-bold text-accent-ink"
              >
                Rematch
              </button>
            ) : (
              <p className="mt-3 rounded-2xl bg-surface-2 px-4 py-3 text-center text-sm text-muted">The host can start a rematch.</p>
            )}
            <Link href="/" className="mt-2 block text-center text-sm text-muted underline underline-offset-4 hover:text-ink">
              New room
            </Link>
          </div>
        )}
        <p className="px-1 text-xs leading-relaxed text-muted">
          2 tiles = 2 points · 3 = 3 · 4 = 5. Room <span className="font-mono">{code}</span>.
        </p>
      </aside>
    </div>
  );
}
