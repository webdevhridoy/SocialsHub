"use client";

import Link from "next/link";
import { useEffect } from "react";

/** Global error boundary (M10): friendly page, no stack traces shown. */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled error:", error.digest ?? error.message);
  }, [error]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-xl font-extrabold text-white">
        S
      </span>
      <h1 className="mt-6 text-2xl font-extrabold">Something went wrong</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-600">
        An unexpected error occurred. Your scheduled posts and data are safe —
        publishing runs in the background worker. Try again, or head back to
        the dashboard.
      </p>
      {error.digest ? (
        <p className="mt-2 font-mono text-xs text-slate-400">Reference: {error.digest}</p>
      ) : null}
      <div className="mt-6 flex gap-3">
        <button
          type="button"
          onClick={reset}
          className="rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700"
        >
          Try again
        </button>
        <Link
          href="/dashboard"
          className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"
        >
          Go to dashboard
        </Link>
      </div>
    </main>
  );
}
