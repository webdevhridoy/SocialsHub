"use client";

import { useState } from "react";
import Link from "next/link";
import { batchPostAction } from "@/lib/actions/batch-actions";
import { Button } from "@/components/ui/primitives";

export interface BatchPost {
  id: string;
  title: string;
  status: string;
  scheduledLabel: string | null;
  destinationsLabel: string;
}

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-slate-200 text-slate-700",
  in_review: "bg-amber-100 text-amber-800",
  approved: "bg-teal-100 text-teal-800",
};

/**
 * Weekly batch approval panel (M5), shown in the calendar side panel.
 * Lists the active client's draft / in-review posts; a manager can
 * approve+schedule or reject the whole selection in one action.
 */
export function BatchReview({
  clientId,
  clientName,
  queueTimesLabel,
  posts,
  canManage,
  canEdit,
  returnParams,
}: {
  clientId: string;
  clientName: string;
  queueTimesLabel: string;
  posts: BatchPost[];
  canManage: boolean;
  canEdit: boolean;
  returnParams: { view: string; date: string; status: string };
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const allSelected = posts.length > 0 && selected.size === posts.length;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div>
      <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
        <svg viewBox="0 0 24 24" className="h-5 w-5 text-blue-600" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 3l9 5-9 5-9-5 9-5zm-9 9l9 5 9-5M3 16l9 5 9-5" />
        </svg>
        Batch review
      </h2>
      <p className="mt-2 text-sm text-slate-600">
        Draft / in-review posts for {clientName}. Queue times: {queueTimesLabel}.
      </p>

      {posts.length === 0 ? (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-blue-50 px-3 py-2.5 text-sm text-slate-700 ring-1 ring-blue-100">
          <svg viewBox="0 0 24 24" className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
            <circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" />
          </svg>
          <span>
            Nothing waiting for review. Create posts in the{" "}
            <Link href="/dashboard/composer" className="font-semibold text-blue-700 hover:underline">
              composer
            </Link>
            .
          </span>
        </p>
      ) : (
        <form action={batchPostAction} className="mt-3 space-y-3">
          <input type="hidden" name="clientId" value={clientId} />
          <input type="hidden" name="view" value={returnParams.view} />
          <input type="hidden" name="date" value={returnParams.date} />
          <input type="hidden" name="status" value={returnParams.status} />

          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={(e) =>
                setSelected(e.target.checked ? new Set(posts.map((p) => p.id)) : new Set())
              }
            />
            Select all ({posts.length})
          </label>

          <ul className="divide-y divide-slate-100">
            {posts.map((post) => (
              <li key={post.id} className="flex items-start gap-2 py-2.5">
                <input
                  type="checkbox"
                  name="postIds"
                  value={post.id}
                  checked={selected.has(post.id)}
                  onChange={() => toggle(post.id)}
                  className="mt-1"
                  aria-label={`Select ${post.title}`}
                />
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/dashboard/composer?postId=${post.id}`}
                    className="block truncate text-sm font-semibold text-slate-800 hover:underline"
                  >
                    {post.title}
                  </Link>
                  <p className="text-xs text-slate-500">
                    {post.scheduledLabel ?? "No time yet — queue slot will be assigned"}
                    {post.destinationsLabel ? ` · ${post.destinationsLabel}` : " · no destinations"}
                  </p>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[post.status] ?? "bg-slate-100 text-slate-600"}`}
                >
                  {post.status.replace("_", " ")}
                </span>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              name="intent"
              value="approve"
              disabled={!canManage || selected.size === 0}
              title={canManage ? undefined : "Manager role required"}
            >
              Approve + schedule ({selected.size})
            </Button>
            <Button
              type="submit"
              name="intent"
              value="fill"
              variant="secondary"
              disabled={!canEdit || selected.size === 0}
            >
              Fill queue slots
            </Button>
            <Button
              type="submit"
              name="intent"
              value="reject"
              variant="secondary"
              disabled={!canManage || selected.size === 0}
              title={canManage ? undefined : "Manager role required"}
            >
              Reject
            </Button>
          </div>
          {!canManage && (
            <p className="text-xs text-slate-500">
              Your role can fill queue slots; approve/reject needs a manager.
            </p>
          )}
        </form>
      )}
    </div>
  );
}
