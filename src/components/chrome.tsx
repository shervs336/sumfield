"use client";

import Link from "next/link";

export const GITHUB = "https://github.com/shervs336/sumfield";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect width="64" height="64" rx="14" fill="var(--accent)" />
      <rect x="10" y="10" width="20" height="20" rx="5" fill="#fffdf8" />
      <rect x="34" y="10" width="20" height="20" rx="5" fill="#fffdf8" opacity=".55" />
      <rect x="10" y="34" width="20" height="20" rx="5" fill="#fffdf8" opacity=".55" />
      <rect x="34" y="34" width="20" height="20" rx="5" fill="#1c1a17" />
    </svg>
  );
}

export function ThemeToggle() {
  const toggle = () => {
    const next = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("sumfield:theme", next ? "dark" : "light");
    } catch {}
  };
  return (
    <button type="button" onClick={toggle} aria-label="Toggle dark mode" className="grid size-9 place-items-center rounded-full border border-line text-muted transition hover:border-line-strong hover:text-ink">
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
        <g className="hidden dark:inline">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </g>
        <path className="dark:hidden" d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
      </svg>
    </button>
  );
}

export function Header({ children }: { children?: React.ReactNode }) {
  return (
    <header className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
      <Link href="/" className="flex items-center gap-2 font-display text-lg font-bold tracking-tight">
        <Logo className="size-7" />
        Sumfield
      </Link>
      <div className="flex items-center gap-2">
        {children}
        <ThemeToggle />
      </div>
    </header>
  );
}
