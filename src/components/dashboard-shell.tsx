"use client";

import { useEffect, useState, type ReactNode } from "react";
import { SidebarNav } from "@/components/sidebar";

export function DashboardShell({
  switcher,
  userFooter,
  children,
}: {
  switcher: ReactNode;
  userFooter: ReactNode;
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
    <div className="flex min-h-screen">
      {/* Mobile top bar */}
      <header className="fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-3 border-b border-slate-200/80 bg-white/95 px-4 text-slate-900 backdrop-blur lg:hidden">
        <button
          type="button"
          aria-label="Open navigation menu"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-lg leading-none text-slate-600 hover:bg-slate-50"
        >
          ☰
        </button>
        <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-gradient-to-br from-brand-500 to-brand-700 font-extrabold text-white shadow-sm">
          S
        </span>
        <span className="font-extrabold tracking-tight">SocialsHub</span>
      </header>

      {/* Backdrop (mobile drawer) */}
      {open && (
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[2px] lg:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-full w-64 shrink-0 flex-col border-r border-slate-200/80 bg-white px-4 py-5 text-slate-900 shadow-card transition-transform lg:shadow-none duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex shrink-0 items-center gap-2 px-1">
          <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-gradient-to-br from-brand-500 to-brand-700 text-lg font-extrabold text-white shadow-sm">
            S
          </span>
          <span className="leading-tight"><span className="block text-[17px] font-extrabold tracking-tight">SocialsHub</span><span className="block text-[11px] font-medium text-slate-400">Creator &amp; agency hub</span></span>
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setOpen(false)}
            className="ml-auto flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 lg:hidden"
          >
            ✕
          </button>
        </div>

        <div className="mt-6 shrink-0">{switcher}</div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-2">
          <SidebarNav onNavigate={() => setOpen(false)} />
        </div>

        <div className="shrink-0 border-t border-slate-100 pt-4">{userFooter}</div>
      </aside>

      <main className="mx-auto w-full min-w-0 max-w-[1440px] flex-1 px-4 pb-8 pt-[4.5rem] sm:px-6 lg:px-8 lg:py-7">
        {children}
      </main>
    </div>
  );
}
