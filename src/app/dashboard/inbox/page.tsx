import Link from "next/link";
import type { CommentStatus, SocialPlatform } from "@prisma/client";
import { prisma } from "@/lib/db";
import { EDITOR_ROLES, MANAGER_ROLES, getActiveContext } from "@/lib/tenant";
import { formatDateTimeInTimeZone } from "@/lib/time";
import {
  commentModerationAction,
  savedReplyAction,
  syncCommentsAction,
} from "@/lib/actions/inbox-actions";
import { InboxReplyForm } from "@/components/inbox-reply-form";
import { Button, Card, FieldError, Input, Label, Textarea } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

const STATUS_STYLES: Record<string, string> = {
  open: "bg-amber-100 text-amber-800",
  replied: "bg-emerald-100 text-emerald-800",
  hidden: "bg-slate-200 text-slate-500",
  resolved: "bg-slate-100 text-slate-600",
};

const PLATFORM_FILTERS = [
  { value: "", label: "All platforms" },
  { value: "facebook", label: "Facebook" },
  { value: "instagram", label: "Instagram" },
];
const STATUS_FILTERS = [
  { value: "", label: "All statuses" },
  { value: "open", label: "Open" },
  { value: "replied", label: "Replied" },
  { value: "hidden", label: "Hidden" },
  { value: "resolved", label: "Resolved" },
];

/**
 * Comments inbox (M6): Facebook + Instagram comments for the active
 * client in one list, with lead flags, reply-as-Page, hide/resolve/
 * assign, saved replies, and manual Graph sync. New comments also
 * arrive via /api/webhooks/meta when webhooks are configured.
 */
export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{
    platform?: string;
    status?: string;
    lead?: string;
    commentId?: string;
    editReply?: string;
    error?: string;
    msg?: string;
  }>;
}) {
  const params = await searchParams;
  const { workspace, client, membership } = await getActiveContext();

  if (!workspace || !membership) {
    return <p className="text-sm text-slate-600">No workspace selected.</p>;
  }
  if (!client) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-extrabold tracking-tight">Inbox</h1>
        <Card>
          <p className="text-sm text-slate-600">
            Add a client first — the inbox shows one brand at a time.{" "}
            <Link href="/dashboard/clients" className="font-semibold text-brand-700 hover:underline">
              Go to Clients
            </Link>
          </p>
        </Card>
      </div>
    );
  }

  const timeZone = client.timezone;
  const platform = PLATFORM_FILTERS.some((f) => f.value === params.platform)
    ? (params.platform as SocialPlatform | "")
    : "";
  const status = STATUS_FILTERS.some((f) => f.value === params.status)
    ? (params.status as CommentStatus | "")
    : "";
  const leadOnly = params.lead === "1";
  const returnParams = { platform, status, lead: leadOnly ? "1" : "" };
  const canEdit = EDITOR_ROLES.includes(membership.role);
  const canManage = MANAGER_ROLES.includes(membership.role);

  const clientWhere = { workspaceId: workspace.id, clientId: client.id };
  const commentInclude = {
    socialAccount: { select: { name: true, platform: true } },
    assignedTo: { select: { name: true, email: true } },
  } as const;
  const [comments, accounts, savedReplies, members, openCount, leadCount] =
    await Promise.all([
      prisma.comment.findMany({
        where: {
          ...clientWhere,
          ...(platform ? { provider: platform } : {}),
          ...(status ? { status } : {}),
          ...(leadOnly ? { isLead: true } : {}),
        },
        include: commentInclude,
        orderBy: { providerCreatedAt: "desc" },
        take: 100,
      }),
      prisma.socialAccount.findMany({
        where: { ...clientWhere, status: "connected" },
        select: { id: true, name: true, platform: true, lastSyncedAt: true },
        orderBy: { platform: "asc" },
      }),
      prisma.savedReply.findMany({
        where: clientWhere,
        orderBy: [{ category: "asc" }, { title: "asc" }],
      }),
      prisma.workspaceMember.findMany({
        where: { workspaceId: workspace.id },
        include: { user: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: "asc" },
      }),
      prisma.comment.count({ where: { ...clientWhere, status: "open" } }),
      prisma.comment.count({
        where: { ...clientWhere, isLead: true, status: "open" },
      }),
    ]);

  const selected =
    comments.find((c) => c.id === params.commentId) ??
    (params.commentId
      ? await prisma.comment.findFirst({
          where: { ...clientWhere, id: params.commentId },
          include: commentInclude,
        })
      : null) ??
    comments[0] ??
    null;

  const threadReplies = selected
    ? await prisma.comment.findMany({
        where: {
          ...clientWhere,
          socialAccountId: selected.socialAccountId,
          parentProviderId: selected.providerCommentId,
        },
        orderBy: { providerCreatedAt: "asc" },
      })
    : [];

  const href = (overrides: Partial<typeof returnParams & { commentId: string }>) => {
    const search = new URLSearchParams();
    const merged = { ...returnParams, commentId: selected?.id ?? "", ...overrides };
    for (const [key, value] of Object.entries(merged)) {
      if (value) search.set(key, value);
    }
    const query = search.toString();
    return query ? `/dashboard/inbox?${query}` : "/dashboard/inbox";
  };
  const pill = (active: boolean) =>
    `rounded-full px-3 py-1 text-sm font-medium ${
      active ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
    }`;
  const editingReply = savedReplies.find((r) => r.id === params.editReply) ?? null;
  const hiddenReturn = (
    <>
      <input type="hidden" name="platform" value={platform} />
      <input type="hidden" name="status" value={status} />
      <input type="hidden" name="lead" value={returnParams.lead} />
      {selected && <input type="hidden" name="commentId" value={selected.id} />}
    </>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Inbox · {client.name}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {openCount} open · {leadCount} open lead{leadCount === 1 ? "" : "s"} ·{" "}
            {accounts.length} connected account{accounts.length === 1 ? "" : "s"} · times in{" "}
            {timeZone}
          </p>
        </div>
        <form action={syncCommentsAction}>
          <input type="hidden" name="clientId" value={client.id} />
          {hiddenReturn}
          <Button type="submit" disabled={!canManage || accounts.length === 0}
            title={canManage ? undefined : "Manager role required"}>
            Sync comments now
          </Button>
        </form>
      </div>

      <FieldError message={params.error} />
      {params.msg && (
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">{params.msg}</p>
      )}

      {accounts.length === 0 && (
        <Card>
          <p className="text-sm text-slate-600">
            No connected Facebook/Instagram accounts for {client.name} yet.{" "}
            <Link href="/dashboard/accounts" className="font-semibold text-brand-700 hover:underline">
              Connect Meta
            </Link>{" "}
            — accounts connected before the comments update should reconnect once to grant
            comment permissions.
          </p>
        </Card>
      )}

      <div className="flex flex-wrap gap-2">
        {PLATFORM_FILTERS.map((f) => (
          <Link key={f.value || "all"} href={href({ platform: f.value as SocialPlatform | "" })} className={pill(platform === f.value)}>
            {f.label}
          </Link>
        ))}
        <span className="mx-1 hidden border-l border-slate-200 sm:block" />
        {STATUS_FILTERS.map((f) => (
          <Link key={f.value || "all"} href={href({ status: f.value as CommentStatus | "" })} className={pill(status === f.value)}>
            {f.label}
          </Link>
        ))}
        <Link href={href({ lead: leadOnly ? "" : "1" })} className={pill(leadOnly)}>
          Leads only
        </Link>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <Card className="p-0">
          {comments.length === 0 ? (
            <p className="p-5 text-sm text-slate-600">
              No comments match these filters.{" "}
              {accounts.length > 0
                ? "Use “Sync comments now” to pull recent comments from Meta, or wait for webhooks."
                : ""}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {comments.map((comment) => (
                <li key={comment.id}>
                  <Link
                    href={href({ commentId: comment.id })}
                    className={`block px-5 py-3.5 hover:bg-slate-50 ${
                      selected?.id === comment.id ? "bg-brand-50/60" : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-800">{comment.authorName}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                        {comment.provider === "facebook" ? "FB" : "IG"} · {comment.socialAccount.name}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[comment.status]}`}>
                        {comment.status}
                      </span>
                      {comment.isLead && (
                        <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-bold text-orange-800">
                          Lead{comment.leadReason ? `: ${comment.leadReason}` : ""}
                        </span>
                      )}
                      <span className="ml-auto text-xs text-slate-500">
                        {formatDateTimeInTimeZone(comment.providerCreatedAt, timeZone)}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm text-slate-700" lang="bn">
                      {comment.text || <span className="italic text-slate-400">(no text)</span>}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Post {comment.providerPostId}
                      {comment.assignedTo
                        ? ` · assigned to ${comment.assignedTo.name ?? comment.assignedTo.email}`
                        : ""}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-6">
          <Card>
            {!selected ? (
              <p className="text-sm text-slate-600">Select a comment to reply.</p>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold">{selected.authorName}</h2>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                      {selected.provider === "facebook" ? "Facebook" : "Instagram"} ·{" "}
                      {selected.socialAccount.name}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[selected.status]}`}>
                      {selected.status}
                    </span>
                    {selected.isLead && (
                      <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-bold text-orange-800">
                        Lead
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {formatDateTimeInTimeZone(selected.providerCreatedAt, timeZone)} · post{" "}
                    {selected.providerPostId}
                    {selected.permalink && (
                      <>
                        {" · "}
                        <a href={selected.permalink} target="_blank" rel="noreferrer"
                          className="font-semibold text-brand-700 hover:underline">
                          View on Meta ↗
                        </a>
                      </>
                    )}
                  </p>
                  <p className="mt-3 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm text-slate-800" lang="bn">
                    {selected.text || "(no text)"}
                  </p>
                  {threadReplies.length > 0 && (
                    <ul className="mt-3 space-y-2 border-l-2 border-brand-100 pl-3">
                      {threadReplies.map((reply) => (
                        <li key={reply.id} className="text-sm">
                          <span className="font-semibold">{reply.authorName}</span>{" "}
                          <span className="text-xs text-slate-500">
                            {formatDateTimeInTimeZone(reply.providerCreatedAt, timeZone)}
                          </span>
                          <p className="whitespace-pre-wrap text-slate-700" lang="bn">{reply.text}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <InboxReplyForm
                  commentId={selected.id}
                  savedReplies={savedReplies.map((r) => ({
                    id: r.id, title: r.title, body: r.body, category: r.category,
                  }))}
                  canReply={canEdit}
                  returnParams={returnParams}
                />

                <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                  {(
                    [
                      { intent: selected.status === "resolved" ? "reopen" : "resolve",
                        label: selected.status === "resolved" ? "Reopen" : "Resolve",
                        disabled: !canEdit },
                      { intent: "lead",
                        label: selected.isLead ? "Remove lead flag" : "Flag as lead",
                        disabled: !canEdit },
                      { intent: "hide", label: "Hide comment",
                        disabled: !canManage || selected.status === "hidden" },
                    ] as const
                  ).map((action) => (
                    <form key={action.intent} action={commentModerationAction}>
                      {hiddenReturn}
                      <Button type="submit" name="intent" value={action.intent}
                        variant="secondary" disabled={action.disabled}
                        title={action.intent === "hide" && !canManage ? "Manager role required" : undefined}>
                        {action.label}
                      </Button>
                    </form>
                  ))}
                </div>

                <form action={commentModerationAction} className="flex items-end gap-2">
                  {hiddenReturn}
                  <div className="flex-1">
                    <Label htmlFor="assigneeId">Assign to</Label>
                    <select id="assigneeId" name="assigneeId"
                      defaultValue={selected.assignedToId ?? ""}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                      <option value="">Unassigned</option>
                      {members.map((member) => (
                        <option key={member.user.id} value={member.user.id}>
                          {member.user.name ?? member.user.email} ({member.role})
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button type="submit" name="intent" value="assign" variant="secondary" disabled={!canEdit}>
                    Assign
                  </Button>
                </form>
              </div>
            )}
          </Card>

          <Card>
            <h2 className="text-lg font-bold">Saved replies</h2>
            <p className="mt-1 text-sm text-slate-600">
              Templates for {client.name}. Keep them honest — never promise a price you
              have not confirmed.
            </p>
            {savedReplies.length > 0 && (
              <ul className="mt-3 divide-y divide-slate-100">
                {savedReplies.map((reply) => (
                  <li key={reply.id} className="py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold">
                        {reply.category ? `${reply.category}: ` : ""}{reply.title}
                      </p>
                      <span className="flex items-center gap-2 text-xs font-semibold">
                        <Link
                          href={`/dashboard/inbox?${new URLSearchParams({
                            ...Object.fromEntries(Object.entries(returnParams).filter(([, v]) => v)),
                            ...(selected ? { commentId: selected.id } : {}),
                            editReply: reply.id,
                          }).toString()}`}
                          className="text-brand-700 hover:underline">
                          Edit
                        </Link>
                        <form action={savedReplyAction}>
                          <input type="hidden" name="clientId" value={client.id} />
                          <input type="hidden" name="savedReplyId" value={reply.id} />
                          {hiddenReturn}
                          <button type="submit" name="intent" value="delete" disabled={!canManage}
                            className="text-red-600 hover:underline disabled:opacity-50">
                            Delete
                          </button>
                        </form>
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-sm text-slate-600" lang="bn">{reply.body}</p>
                  </li>
                ))}
              </ul>
            )}
            <form action={savedReplyAction} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
              <input type="hidden" name="clientId" value={client.id} />
              {hiddenReturn}
              {editingReply && <input type="hidden" name="savedReplyId" value={editingReply.id} />}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="sr-title">Title</Label>
                  <Input id="sr-title" name="title" required defaultValue={editingReply?.title ?? ""}
                    placeholder="Price reply" />
                </div>
                <div>
                  <Label htmlFor="sr-category">Category</Label>
                  <Input id="sr-category" name="category" defaultValue={editingReply?.category ?? ""}
                    placeholder="price / demo / order" />
                </div>
              </div>
              <div>
                <Label htmlFor="sr-body">Reply text</Label>
                <Textarea id="sr-body" name="body" required rows={3} lang="bn"
                  defaultValue={editingReply?.body ?? ""} />
              </div>
              <div className="flex gap-2">
                <Button type="submit" name="intent" value={editingReply ? "update" : "create"}
                  disabled={!canEdit}>
                  {editingReply ? "Update saved reply" : "Add saved reply"}
                </Button>
                {editingReply && (
                  <Link href={href({})} className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">
                    Cancel edit
                  </Link>
                )}
              </div>
            </form>
          </Card>
        </div>
      </div>
    </div>
  );
}
