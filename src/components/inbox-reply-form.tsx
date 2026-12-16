"use client";

import { useState, useTransition } from "react";
import { commentModerationAction, replyCommentAction } from "@/lib/actions/inbox-actions";
import { replySuggestionAction } from "@/lib/actions/ai-actions";

export interface SavedReplyOption {
  id: string;
  title: string;
  body: string;
  category: string | null;
}

export type InboxReturnParams = {
  platform: string; status: string; lead: string;
  q: string; range: string; sort: string; page: string;
};

function Hidden({ commentId, p, tab }: { commentId: string; p: InboxReturnParams; tab?: string }) {
  return (
    <>
      <input type="hidden" name="commentId" value={commentId} />
      <input type="hidden" name="platform" value={p.platform} />
      <input type="hidden" name="status" value={p.status} />
      <input type="hidden" name="lead" value={p.lead} />
      <input type="hidden" name="q" value={p.q} />
      <input type="hidden" name="range" value={p.range} />
      <input type="hidden" name="sort" value={p.sort} />
      <input type="hidden" name="page" value={p.page} />
      {tab && <input type="hidden" name="tab" value={tab} />}
    </>
  );
}

/**
 * Detail-panel reply area: Reply / Internal Note tabs, AI suggestion,
 * live counter, and Quick Replies (real saved replies — click inserts).
 * Internal notes are team-only and never sent to Meta.
 */
export function InboxReplyForm({
  commentId, savedReplies, canReply, returnParams, internalNote, initialTab,
}: {
  commentId: string;
  savedReplies: SavedReplyOption[];
  canReply: boolean;
  returnParams: InboxReturnParams;
  internalNote: string | null;
  initialTab: string;
}) {
  const [tab, setTab] = useState<"reply" | "note">(initialTab === "note" ? "note" : "reply");
  const [text, setText] = useState("");
  const [note, setNote] = useState(internalNote ?? "");
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [aiPending, startAi] = useTransition();

  function runAiReply() {
    startAi(async () => {
      const result = await replySuggestionAction(commentId);
      if (result.ok && result.reply) {
        setText(result.reply);
        setAiNote(
          (result.source === "openai" ? "AI draft — review, then send." : `Template draft (${result.note ?? "fallback"}) — review, then send.`) +
            (result.priceFlags.length > 0
              ? ` ⚠ Possible invented price: ${result.priceFlags.join(", ")} — verify!` : ""),
        );
      } else setAiNote(result.note ?? "AI reply failed.");
    });
  }
  const insert = (body: string) =>
    setText((prev) => (prev.trim() ? `${prev.trimEnd()}\n${body}` : body));

  const tabCls = (active: boolean) =>
    `flex items-center gap-1.5 border-b-2 px-1 pb-2 text-sm font-semibold transition ${
      active ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"}`;

  return (
    <div>
      <div className="flex gap-5 border-b border-slate-100">
        <button type="button" className={tabCls(tab === "reply")} onClick={() => setTab("reply")}>
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M9 17l-5-5 5-5M4 12h9a7 7 0 017 7v1" strokeLinecap="round" strokeLinejoin="round"/></svg>
          Reply
        </button>
        <button type="button" className={tabCls(tab === "note")} onClick={() => setTab("note")}>
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6" strokeLinecap="round"/></svg>
          Internal Note
        </button>
      </div>

      {tab === "reply" ? (
        <form action={replyCommentAction} className="mt-3">
          <Hidden commentId={commentId} p={returnParams} />
          {canReply && (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <button type="button" onClick={runAiReply} disabled={aiPending}
                className="rounded-full bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-700 ring-1 ring-inset ring-violet-100 hover:bg-violet-100 disabled:opacity-60">
                {aiPending ? "Drafting…" : "✨ AI reply suggestion"}
              </button>
              {aiNote && <span className="text-xs text-slate-500">{aiNote}</span>}
            </div>
          )}
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
            <textarea name="replyText" value={text} onChange={(e) => setText(e.target.value)}
              rows={4} maxLength={2000} lang="bn" placeholder="Type your reply…"
              className="w-full resize-none rounded-2xl bg-transparent px-4 py-3 text-sm outline-none placeholder:text-slate-400" />
            <div className="flex items-center gap-1 px-3 pb-3">
              {["😊", "🙏", "👍"].map((e) => (
                <button key={e} type="button" title={`Insert ${e}`} onClick={() => setText((t) => t + e)}
                  className="rounded-full p-1.5 text-base leading-none hover:bg-slate-100">{e}</button>
              ))}
              <span className="ml-auto mr-3 text-xs text-slate-400">{text.length}/2000</span>
              <button type="submit" disabled={!canReply || !text.trim()}
                title={canReply ? undefined : "Editor role required"}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden><path d="M3 11l18-8-8 18-2.5-7.5L3 11z"/></svg>
                Send Reply
              </button>
            </div>
          </div>
          {!canReply && <p className="mt-2 text-xs text-slate-500">Your role is view-only here.</p>}
        </form>
      ) : (
        <form action={commentModerationAction} className="mt-3">
          <Hidden commentId={commentId} p={returnParams} tab="note" />
          <div className="rounded-2xl border border-amber-200 bg-amber-50/60 shadow-sm focus-within:border-amber-400 focus-within:ring-2 focus-within:ring-amber-100">
            <textarea name="internalNote" value={note} onChange={(e) => setNote(e.target.value)}
              rows={4} maxLength={2000} lang="bn"
              placeholder="Team-only note — never sent to Meta…"
              className="w-full resize-none rounded-2xl bg-transparent px-4 py-3 text-sm outline-none placeholder:text-slate-400" />
            <div className="flex items-center px-3 pb-3">
              <span className="text-xs text-slate-500">{note.length}/2000 · visible to your team only</span>
              <button type="submit" name="intent" value="note" disabled={!canReply}
                className="ml-auto rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-600 disabled:opacity-50">
                Save note
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="mt-5">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
            <span className="text-violet-600" aria-hidden>⚡</span> Quick Replies
          </h3>
        </div>
        {savedReplies.length === 0 ? (
          <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-500">
            No saved replies yet for this brand.
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {savedReplies.slice(0, 6).map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => { setTab("reply"); insert(r.body); }} title={r.body}
                  className="flex w-full items-center gap-2.5 rounded-xl border border-slate-100 bg-violet-50/50 px-3 py-2.5 text-left text-sm text-slate-700 transition hover:border-violet-200 hover:bg-violet-50">
                  <span className="text-violet-500" aria-hidden>▣</span>
                  <span className="min-w-0 flex-1 truncate" lang="bn">
                    <span className="font-semibold text-slate-800">{r.category ? `${r.category}: ` : ""}{r.title}</span>
                    {" — "}{r.body}
                  </span>
                  <span className="shrink-0 text-slate-400" aria-hidden>⧉</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
