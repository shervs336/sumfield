import { GITHUB, Header } from "@/components/chrome";
import { Start } from "@/components/start";

// A tiny static board for the hero: the highlighted line adds up to the target.
const DEMO = [4, 7, 2, 9, 3, 6, 8, 1, 5, 3, 7, 2, 2, 6, 9, 4, 1, 8, 5, 3, 1, 7, 6, 2, 9, 4, 8, 2, 5, 3, 3, 2, 6, 1, 8, 7];
const PICKED = new Set([13, 14, 15]); // 6 + 9 + 4 = 19
const OWNED: Record<number, string> = { 0: "#2b7de9", 1: "#2b7de9", 26: "#17a66b", 32: "#17a66b", 20: "#c48a00", 21: "#c48a00", 22: "#c48a00", 23: "#c48a00" };

export default function Home() {
  return (
    <>
      <Header />
      <main className="mx-auto max-w-5xl px-4 pb-20 sm:px-6">
        <section className="grid grid-cols-1 items-center gap-12 pt-8 sm:pt-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.16em] text-muted">Realtime · 2–8 players · no sign-up</p>
            <h1 className="mt-4 font-display text-[3.2rem] font-extrabold leading-[0.95] tracking-tight sm:text-7xl">
              A race to <span className="text-accent">add up.</span>
            </h1>
            <p className="mt-6 max-w-md text-lg leading-relaxed text-muted">
              Spot a line of tiles that makes the target before anyone else does. Share a link, and everyone plays on the same board in real
              time.
            </p>
            <Start />
          </div>
          <div className="float-demo mx-auto w-full max-w-sm" aria-hidden>
            <div className="mb-4 flex items-end justify-between">
              <div>
                <div className="text-xs font-medium uppercase tracking-wide text-muted">Target</div>
                <div className="font-display text-6xl font-extrabold leading-none tabular">19</div>
              </div>
              <div className="rounded-full bg-surface-2 px-3 py-1 font-mono text-sm tabular">1:24</div>
            </div>
            <div className="grid grid-cols-6 gap-1.5 rounded-3xl bg-surface-2 p-2.5">
              {DEMO.map((d, i) => (
                <div
                  key={i}
                  className="tile grid aspect-square place-items-center rounded-xl font-display text-xl font-bold"
                  data-selected={PICKED.has(i)}
                  data-owned={!!OWNED[i]}
                  style={OWNED[i] ? { background: OWNED[i], color: "#fff" } : undefined}
                >
                  {d}
                </div>
              ))}
            </div>
            <p className="mt-3 text-center text-sm text-muted">6 + 9 + 4 = 19 · three tiles, three points</p>
          </div>
        </section>

        <section className="mt-24 grid grid-cols-1 gap-4 md:grid-cols-3" aria-label="How to play">
          {[
            ["1. Make the target", "Pick 2–4 tiles in a straight line, across or down, with no gaps. When they add up to the target, they're yours."],
            ["2. Be first", "Everyone sees the same board. The server decides who got there first, so there's no arguing."],
            ["3. Go long", "Two tiles score 2, three score 3, four score 5. A wrong sum locks you out for two seconds. Most points in two minutes wins."],
          ].map(([t, b]) => (
            <div key={t} className="rounded-3xl border border-line bg-surface p-6">
              <h2 className="font-display text-xl font-bold">{t}</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">{b}</p>
            </div>
          ))}
        </section>
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-5xl flex-wrap justify-between gap-3 px-4 py-8 text-sm text-muted sm:px-6">
          <p>Sumfield · an original game · a portfolio project</p>
          <div className="flex gap-4">
            <a href={GITHUB} className="hover:text-ink">
              GitHub
            </a>
            <a href={`${GITHUB}/blob/main/docs/case-study.md`} className="hover:text-ink">
              Case study
            </a>
          </div>
        </div>
      </footer>
    </>
  );
}
