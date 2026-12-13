"use client";

import { useState, useTransition } from "react";
import { replyCommentAction } from "@/lib/actions/inbox-actions";
import { replySuggestionAction } from "@/lib/actions/ai-actions";
import { Button, Textarea } from "@/components/ui/primitives";

export interface SavedReplyOption {
  id: string;
  title: string;
  body: string;
  category: string | null;
}

/**
 * Reply form for the selected inbox comment (M6), with one-click
 * saved-reply insertion. Sending posts as the Page/IG account via the
 * server action — nothing is sent automatically.
 */
export function InboxReplyForm({
  commentId,
  savedReplies,
  canReply,
  returnParams,
}: {
  commentId: string;
  savedReplies: SavedReplyOption[];
  canReply: boolean;
  returnParams: { platform: string; status: string; lead: string };
}) {
  const [text, setText] = useState("");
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
              ? ` ⚠ Possible invented price: ${result.priceFlags.join(", ")} — verify!`
              : ""),
        );
      } else {
        setAiNote(result.note ?? "AI reply failed.");
      }
    });
  }

  function insert(body: string) {
    setText((prev) => (prev.trim() ? `${prev.trimEnd()}\n${body}` : body));
  }

  return (
    <form action={replyCommentAction} className="space-y-3">
      <input type="hidden" name="commentId" value={commentId} />
      <input type="hidden" name="platform" value={returnParams.platform} />
      <input type="hidden" name="status" value={returnParams.status} />
      <input type="hidden" name="lead" value={returnParams.lead} />

      {savedReplies.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {savedReplies.map((reply) => (
            <button
              key={reply.id}
              type="button"
              onClick={() => insert(reply.body)}
              title={reply.body}
              className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-brand-50 hover:text-brand-800"
            >
              {reply.category ? `${reply.category}: ` : ""}
              {reply.title}
            </button>
          ))}
        </div>
      )}

      {canReply && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" className="px-2 py-1 text-xs" onClick={runAiReply} disabled={aiPending}>
            {aiPending ? "Drafting…" : "✨ AI reply suggestion"}
          </Button>
          {aiNote ? <span className="text-xs text-slate-600">{aiNote}</span> : null}
        </div>
      )}

      <Textarea
        name="replyText"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        maxLength={2000}
        placeholder="Write a reply… (posts as the Page/account)"
        lang="bn"
      />
      <div className="flex items-center gap-3">
        <Button
          type="submit"
          disabled={!canReply || text.trim().length === 0}
          title={canReply ? undefined : "Editor role required"}
        >
          Send reply
        </Button>
        <span className="text-xs text-slate-500">{text.length}/2000</span>
        {!canReply && (
          <span className="text-xs text-slate-500">Your role is view-only here.</span>
        )}
      </div>
    </form>
  );
}
