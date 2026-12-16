"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SidebarNav } from "@/components/sidebar";

export type SearchItem = { label: string; href: string; sub?: string };

function TopSearch({ items }: { items: SearchItem[] }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return items
      .filter((i) => `${i.label} ${i.sub ?? ""}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [items, query]);

  const showResults = focused && query.trim().length > 0;

  return (
    <div className="relative w-full max-w-[620px]">
      <div className="flex items-center gap-2.5 rounded-full border border-white/70 bg-white/85 px-4 py-2.5 shadow-[0_10px_30px_-18px_rgba(30,64,175,0.45)] backdrop-blur transition focus-within:border-blue-200 focus-within:bg-white">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-[18px] w-[18px] shrink-0 text-slate-500" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" strokeLinecap="round" />
        </svg>
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => window.setTimeout(() => setFocused(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && results[0]) {
              router.push(results[0].href);
              setQuery("");
            }
            if (e.key === "Escape") setQuery("");
          }}
          placeholder="Search anything...  (⌘ + K)"
          aria-label="Search pages and clients"
          className="w-full bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
        />
      </div>
      {showResults && (
        <div className="absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xl">
          {results.length === 0 ? (
            <p className="px-4 py-3 text-sm text-slate-500">No matches for “{query}”.</p>
          ) : (
            results.map((item) => (
              <Link
                key={`${item.href}-${item.label}`}
                href={item.href}
                onClick={() => setQuery("")}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm transition hover:bg-blue-50"
              >
                <span className="font-semibold text-slate-800">{item.label}</span>
                {item.sub ? <span className="truncate text-xs text-slate-400">{item.sub}</span> : null}
              </Link>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function DashboardShell({
  switcher,
  userFooter,
  searchItems = [],
  notificationCount = 0,
  children,
}: {
  switcher: ReactNode;
  userFooter: ReactNode;
  searchItems?: SearchItem[];
  notificationCount?: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <div className="flex min-h-screen bg-[#eef1fb]">
      {/* Mobile top bar */}
      <header className="fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-3 bg-[#0a1730] px-4 text-white lg:hidden">
        <button
          type="button"
          aria-label="Open navigation menu"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 text-lg leading-none text-slate-200 hover:bg-white/10"
        >
          ☰
        </button>
        <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-gradient-to-br from-blue-500 to-indigo-600 font-extrabold text-white shadow-sm">
          S
        </span>
        <span className="font-extrabold tracking-tight">SocialsHub</span>
        <Link
          href="/dashboard/composer"
          className="ml-auto inline-flex items-center gap-1 rounded-full bg-blue-600 px-3.5 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-500"
        >
          + New post
        </Link>
      </header>

      {/* Backdrop (mobile drawer) */}
      {open && (
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-[2px] lg:hidden"
        />
      )}

      {/* Dark navy sidebar (reference design) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-full w-[248px] shrink-0 flex-col bg-gradient-to-b from-[#0b1c3d] via-[#0a1730] to-[#071226] px-4 py-5 text-white shadow-2xl transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 lg:shadow-none ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex shrink-0 items-center gap-2.5 px-1">
          <span className="flex h-10 w-10 items-center justify-center rounded-[11px] bg-gradient-to-br from-blue-500 via-blue-600 to-indigo-600 text-lg font-extrabold text-white shadow-[0_10px_24px_-10px_rgba(59,130,246,0.9)]">
            S
          </span>
          <span className="leading-tight">
            <span className="block text-[17px] font-extrabold tracking-tight">SocialsHub</span>
            <span className="block text-[11px] font-medium text-slate-400">Manage. Create. Grow.</span>
          </span>
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setOpen(false)}
            className="ml-auto flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 text-slate-300 hover:bg-white/10 lg:hidden"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto pb-2 pr-0.5 [scrollbar-color:rgba(148,163,184,0.35)_transparent]">
          <SidebarNav onNavigate={() => setOpen(false)} switcher={switcher} />
        </div>

        <div className="shrink-0 border-t border-white/10 pt-4">{userFooter}</div>
      </aside>

      {/* Main column with lavender wave header backdrop */}
      <div className="relative min-w-0 flex-1 overflow-x-clip">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[340px] overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-b from-[#e3e9fd] via-[#edf0fd] to-transparent" />
          <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1440 340" preserveAspectRatio="none" aria-hidden>
            <path d="M0 210 C 240 120, 420 300, 720 210 S 1180 60, 1440 150 L1440 0 L0 0 Z" fill="rgba(165,180,252,0.35)" />
            <path d="M0 260 C 280 170, 520 330, 820 240 S 1220 110, 1440 200 L1440 0 L0 0 Z" fill="rgba(191,219,254,0.45)" />
            <path d="M0 150 C 320 240, 620 90, 920 160 S 1280 260, 1440 190" fill="none" stroke="rgba(147,197,253,0.65)" strokeWidth="2" />
            <path d="M0 300 C 360 220, 700 340, 1040 260 S 1330 180, 1440 240" fill="none" stroke="rgba(165,180,252,0.5)" strokeWidth="2" />
          </svg>
        </div>

        <div className="relative mx-auto w-full max-w-[1440px] px-4 pb-10 pt-[4.5rem] sm:px-6 lg:px-9 lg:pt-6">
          {/* Top bar: search + bell + New post (desktop) */}
          <div className="mb-7 hidden items-center gap-4 lg:flex">
            <TopSearch items={searchItems} />
            <div className="ml-auto flex items-center gap-3">
              <Link
                href="/dashboard/inbox?status=open"
                aria-label={notificationCount > 0 ? `Inbox, ${notificationCount} open comments` : "Inbox"}
                className="relative flex h-11 w-11 items-center justify-center rounded-full border border-white/70 bg-white/85 text-slate-600 shadow-[0_10px_30px_-18px_rgba(30,64,175,0.45)] backdrop-blur transition hover:bg-white hover:text-blue-700"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden>
                  <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
                  <path d="M13.7 21a2 2 0 0 1-3.4 0" />
                </svg>
                {notificationCount > 0 && (
                  <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-red-500 ring-2 ring-white" aria-hidden />
                )}
              </Link>
              <Link
                href="/dashboard/composer"
                className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-blue-600 to-blue-500 px-5 py-2.5 text-sm font-semibold text-white shadow-[0_14px_28px_-12px_rgba(37,99,235,0.9)] transition hover:from-blue-500 hover:to-blue-400"
              >
                + New post
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                  <path d="m22 2-7 20-4-9-9-4Z" />
                  <path d="M22 2 11 13" />
                </svg>
              </Link>
            </div>
          </div>

          <main>{children}</main>
        </div>
      </div>
    </div>
  );
}
