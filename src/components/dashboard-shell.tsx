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
      <header className="fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-3 bg-slate-900 px-4 text-white lg:hidden">
        <button
          type="button"
          aria-label="Open navigation menu"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 text-lg leading-none hover:bg-slate-800"
        >
          ☰
        </button>
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 font-extrabold">
          S
        </span>
        <span className="font-bold">SocialsHub</span>
      </header>

      {/* Backdrop (mobile drawer) */}
      {open && (
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/60 lg:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-full w-64 shrink-0 flex-col bg-slate-900 px-4 py-5 text-white transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex shrink-0 items-center gap-2 px-1">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-lg font-extrabold">
            S
          </span>
          <span className="text-lg font-bold">SocialsHub</span>
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setOpen(false)}
            className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 hover:bg-slate-800 lg:hidden"
          >
            ✕
          </button>
        </div>

        <div className="mt-6 shrink-0">{switcher}</div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-2">
          <SidebarNav onNavigate={() => setOpen(false)} />
        </div>

        <div className="shrink-0 border-t border-slate-800 pt-4">{userFooter}</div>
      </aside>

      <main className="min-w-0 flex-1 px-4 pb-6 pt-[4.5rem] sm:px-6 lg:px-10 lg:py-6">
        {children}
      </main>
    </div>
  );
}
