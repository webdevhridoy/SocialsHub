import Link from "next/link";
import type { ReactNode } from "react";
import type { CommentStatus, SocialPlatform } from "@prisma/client";
import { prisma } from "@/lib/db";
import { EDITOR_ROLES, MANAGER_ROLES, getActiveContext } from "@/lib/tenant";
import { addDaysToDateKey, dateKeyInTimeZone, formatDateTimeInTimeZone } from "@/lib/time";
import {
  commentModerationAction,
  conversationModerationAction,
  replyMessageAction,
  syncCommentsAction,
  syncMessagesAction,
} from "@/lib/actions/inbox-actions";
import { replyWindowState } from "@/lib/messages";
import { InboxReplyForm } from "@/components/inbox-reply-form";
import { Button, Card, FieldError, Label } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 6;
const STATUS_LABEL: Record<string, string> = {
  open: "Unread", replied: "Replied", hidden: "Hidden", resolved: "Resolved",
};
const STATUS_BADGE: Record<string, string> = {
  open: "bg-blue-50 text-blue-700 ring-blue-100",
  replied: "bg-slate-100 text-slate-600 ring-slate-200",
  hidden: "bg-slate-200 text-slate-500 ring-slate-300",
  resolved: "bg-emerald-50 text-emerald-700 ring-emerald-100",
};
const AVATAR_COLORS = [
  "bg-blue-100 text-blue-700", "bg-pink-100 text-pink-700", "bg-emerald-100 text-emerald-700",
  "bg-amber-100 text-amber-700", "bg-violet-100 text-violet-700", "bg-cyan-100 text-cyan-700",
];
const avatarColor = (name: string) =>
  AVATAR_COLORS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_COLORS.length];

function PlatformIcon({ platform, className = "h-4 w-4" }: { platform: string; className?: string }) {
  if (platform === "instagram")
    return (
      <span className={`inline-flex shrink-0 items-center justify-center rounded-[5px] bg-gradient-to-tr from-amber-500 via-pink-500 to-violet-600 text-[9px] font-black text-white ${className}`} aria-label="Instagram">◎</span>
    );
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-full bg-blue-600 text-[10px] font-black lowercase text-white ${className}`} aria-label="Facebook">f</span>
  );
}

function Avatar({ name, platform, size = "h-11 w-11 text-base" }: { name: string; platform: string; size?: string }) {
  return (
    <span className="relative shrink-0">
      <span className={`flex items-center justify-center rounded-full font-bold ${avatarColor(name)} ${size}`}>
        {(name.trim()[0] ?? "?").toUpperCase()}
      </span>
      <span className="absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-white">
        <PlatformIcon platform={platform} className="h-4 w-4" />
      </span>
    </span>
  );
}

/* Real last-7-days mini charts; zero data = flat baseline, never fake waves. */
function Sparkline({ values, stroke, fill }: { values: number[]; stroke: string; fill: string }) {
  const w = 120, h = 44, max = Math.max(1, ...values);
  const pts = values.map((v, i) => [(i / Math.max(1, values.length - 1)) * w, h - 3 - (v / max) * (h - 10)] as const);
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-11 w-[110px]" aria-hidden preserveAspectRatio="none">
      <path d={`${line} L${w},${h} L0,${h} Z`} fill={fill} />
      <path d={line} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function MiniBars({ values, color }: { values: number[]; color: string }) {
  const max = Math.max(1, ...values);
  return (
    <div className="flex h-11 w-[110px] items-end gap-[5px]" aria-hidden>
      {values.map((v, i) => (
        <div key={i} className="flex-1 rounded-t-[3px]"
          style={{ height: `${Math.max(14, (v / max) * 100)}%`, backgroundColor: color, opacity: v === 0 ? 0.35 : 0.55 + (v / max) * 0.45 }} />
      ))}
    </div>
  );
}

function relativeTime(date: Date): string {
  const mins = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return days < 30 ? `${days}d ago` : `${Math.floor(days / 30)}mo ago`;
}

type Params = {
  platform?: string; status?: string; lead?: string; q?: string; range?: string;
  sort?: string; page?: string; commentId?: string; conversationId?: string; view?: string; editReply?: string; tab?: string;
  error?: string; msg?: string;
};

/**
 * Comments inbox — exact-design layout: tabs, real stat cards, filters
 * column, comment list with pagination, detail panel with Reply /
 * Internal Note + Quick Replies. Messages tab = Messenger + IG DM
 * conversations (sync/webhook, 24h-window reply, unread, resolve).
 * All counts/charts are real.
 */
export default async function InboxPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const { workspace, client, membership } = await getActiveContext();
  if (!workspace || !membership) return <p className="text-sm text-slate-600">No workspace selected.</p>;
  if (!client) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-extrabold tracking-tight">Inbox</h1>
        <Card><p className="text-sm text-slate-600">
          Add a client first — the inbox shows one brand at a time.{" "}
          <Link href="/dashboard/clients" className="font-semibold text-brand-700 hover:underline">Go to Clients</Link>
        </p></Card>
      </div>
    );
  }

  const timeZone = client.timezone;
  const platform = (["facebook", "instagram"].includes(params.platform ?? "") ? params.platform : "") as SocialPlatform | "";
  const status = (["open", "replied", "hidden", "resolved"].includes(params.status ?? "") ? params.status : "") as CommentStatus | "";
  const leadOnly = params.lead === "1";
  const q = (params.q ?? "").trim().slice(0, 100);
  const range = ["7", "30", "90", "all"].includes(params.range ?? "") ? params.range! : "30";
  const sort = params.sort === "old" ? "old" : "new";
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const view = params.view === "messages" ? "messages" : "comments";
  const canEdit = EDITOR_ROLES.includes(membership.role);
  const canManage = MANAGER_ROLES.includes(membership.role);
  const returnParams = { platform, status, lead: leadOnly ? "1" : "", q, range, sort, page: String(page) };

  const clientWhere = { workspaceId: workspace.id, clientId: client.id };
  const rangeWhere = range === "all" ? {} : { providerCreatedAt: { gte: new Date(Date.now() - Number(range) * 86400000) } };
  const listWhere = {
    ...clientWhere, ...rangeWhere,
    ...(platform ? { provider: platform } : {}),
    ...(status ? { status } : {}),
    ...(leadOnly ? { isLead: true } : {}),
    ...(q ? { OR: [
      { authorName: { contains: q, mode: "insensitive" as const } },
      { text: { contains: q, mode: "insensitive" as const } },
    ] } : {}),
  };
  const commentInclude = {
    socialAccount: { select: { name: true, platform: true } },
    assignedTo: { select: { name: true, email: true } },
  } as const;

  const since7 = new Date(Date.now() - 7 * 86400000);
  const [totalCount, filteredCount, statusGroups, platformGroups, leadTotal, accounts, savedReplies, members, recent] =
    await Promise.all([
      prisma.comment.count({ where: clientWhere }),
      prisma.comment.count({ where: listWhere }),
      prisma.comment.groupBy({ by: ["status"], where: clientWhere, _count: true }),
      prisma.comment.groupBy({ by: ["provider"], where: clientWhere, _count: true }),
      prisma.comment.count({ where: { ...clientWhere, isLead: true } }),
      prisma.socialAccount.findMany({
        where: { ...clientWhere, status: "connected" },
        select: { id: true, name: true, platform: true }, orderBy: { platform: "asc" },
      }),
      prisma.savedReply.findMany({ where: clientWhere, orderBy: [{ category: "asc" }, { title: "asc" }] }),
      prisma.workspaceMember.findMany({
        where: { workspaceId: workspace.id },
        include: { user: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: "asc" },
      }),
      prisma.comment.findMany({
        where: { ...clientWhere, providerCreatedAt: { gte: since7 } },
        select: { providerCreatedAt: true, status: true, isLead: true },
      }),
    ]);
  const byStatus = Object.fromEntries(statusGroups.map((g) => [g.status, g._count]));
  const byPlatform = Object.fromEntries(platformGroups.map((g) => [g.provider, g._count]));
  const unread = byStatus.open ?? 0;

  const totalPages = Math.max(1, Math.ceil(filteredCount / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const comments = await prisma.comment.findMany({
    where: listWhere, include: commentInclude,
    orderBy: { providerCreatedAt: sort === "old" ? "asc" : "desc" },
    skip: (safePage - 1) * PAGE_SIZE, take: PAGE_SIZE,
  });
  const selected =
    comments.find((c) => c.id === params.commentId) ??
    (params.commentId
      ? await prisma.comment.findFirst({ where: { ...clientWhere, id: params.commentId }, include: commentInclude })
      : null) ??
    comments[0] ?? null;
  const threadReplies = selected
    ? await prisma.comment.findMany({
        where: { ...clientWhere, socialAccountId: selected.socialAccountId, parentProviderId: selected.providerCommentId },
        orderBy: { providerCreatedAt: "asc" },
      })
    : [];

  const msgPlatform = platform === "facebook" ? "messenger" as const : platform === "instagram" ? "instagram" as const : "";
  const convWhere = {
    ...clientWhere,
    ...(msgPlatform ? { platform: msgPlatform } : {}),
    ...(status === "open" || status === "resolved" ? { status } : {}),
    ...(q ? { OR: [
      { participantName: { contains: q, mode: "insensitive" as const } },
      { lastMessagePreview: { contains: q, mode: "insensitive" as const } },
    ] } : {}),
  };
  const [convTotal, convUnreadAgg, conversations] = await Promise.all([
    prisma.conversation.count({ where: clientWhere }),
    prisma.conversation.aggregate({ where: clientWhere, _sum: { unreadCount: true } }),
    prisma.conversation.findMany({
      where: convWhere,
      include: { socialAccount: { select: { name: true, platform: true } } },
      orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
      take: 50,
    }),
  ]);
  const convUnread = convUnreadAgg._sum.unreadCount ?? 0;
  const selectedConv =
    conversations.find((c) => c.id === params.conversationId) ??
    (params.conversationId
      ? await prisma.conversation.findFirst({
          where: { ...clientWhere, id: params.conversationId },
          include: { socialAccount: { select: { name: true, platform: true } } },
        })
      : null) ??
    conversations[0] ?? null;
  const convMessages = selectedConv
    ? (await prisma.message.findMany({
        where: { ...clientWhere, conversationId: selectedConv.id },
        orderBy: { providerCreatedAt: "desc" },
        take: 100,
      })).reverse()
    : [];
  const replyWindow = selectedConv ? replyWindowState(selectedConv.lastInboundAt) : null;

  // Real last-7-days series in client timezone.
  const todayKey = dateKeyInTimeZone(new Date(), timeZone);
  const dayKeys = Array.from({ length: 7 }, (_, i) => addDaysToDateKey(todayKey, i - 6));
  const series = (pred: (c: (typeof recent)[number]) => boolean) =>
    dayKeys.map((k) => recent.filter((c) => pred(c) && dateKeyInTimeZone(c.providerCreatedAt, timeZone) === k).length);

  const href = (over: Partial<Record<string, string>>) => {
    const merged: Record<string, string> = { ...returnParams, view: view === "messages" ? "messages" : "", page: String(safePage), commentId: selected?.id ?? "", conversationId: selectedConv?.id ?? "", ...over };
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) if (v && !(k === "range" && v === "30") && !(k === "sort" && v === "new") && !(k === "page" && v === "1")) s.set(k, v);
    const qs = s.toString();
    return qs ? `/dashboard/inbox?${qs}` : "/dashboard/inbox";
  };
  const hiddenReturn = (
    <>
      <input type="hidden" name="platform" value={platform} />
      <input type="hidden" name="status" value={status} />
      <input type="hidden" name="lead" value={returnParams.lead} />
      <input type="hidden" name="q" value={q} />
      <input type="hidden" name="range" value={range} />
      <input type="hidden" name="sort" value={sort} />
      <input type="hidden" name="page" value={safePage} />
      {selected && <input type="hidden" name="commentId" value={selected.id} />}
      <input type="hidden" name="view" value={view} />
      {selectedConv && <input type="hidden" name="conversationId" value={selectedConv.id} />}
    </>
  );

  const stats: { label: string; value: number; chip: string; icon: ReactNode; chart: ReactNode; href: string }[] = [
    { label: "Total Comments", value: totalCount, chip: "bg-blue-50 text-blue-600", icon: "💬",
      chart: <Sparkline values={series(() => true)} stroke="#3b82f6" fill="rgba(59,130,246,0.14)" />, href: href({ status: "", lead: "", page: "1" }) },
    { label: "Unread", value: unread, chip: "bg-pink-50 text-pink-500", icon: "●",
      chart: <Sparkline values={series((c) => c.status === "open")} stroke="#ec4899" fill="rgba(236,72,153,0.14)" />, href: href({ status: "open", lead: "", page: "1" }) },
    { label: "Resolved", value: byStatus.resolved ?? 0, chip: "bg-emerald-50 text-emerald-600", icon: "✓",
      chart: <Sparkline values={series((c) => c.status === "resolved")} stroke="#10b981" fill="rgba(16,185,129,0.14)" />, href: href({ status: "resolved", lead: "", page: "1" }) },
    { label: "Leads", value: leadTotal, chip: "bg-violet-50 text-violet-600", icon: "👥",
      chart: <MiniBars values={series((c) => c.isLead)} color="#a78bfa" />, href: href({ lead: "1", status: "", page: "1" }) },
  ];

  const filterRow = (active: boolean) =>
    `flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition ${active ? "bg-blue-50 font-semibold text-blue-700 ring-1 ring-inset ring-blue-100" : "text-slate-600 hover:bg-slate-50"}`;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-4">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-xl text-white shadow-sm" aria-hidden>💬</span>
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Inbox – {client.name}</h1>
          <p className="text-sm text-slate-500">Manage comments, Messenger + Instagram messages and leads from your social media channels. · times in {timeZone}</p>
        </div>
        <form action={view === "messages" ? syncMessagesAction : syncCommentsAction} className="ml-auto">
          <input type="hidden" name="clientId" value={client.id} />
          {hiddenReturn}
          <Button type="submit" disabled={!canManage || accounts.length === 0}
            title={canManage ? undefined : "Manager role required"}>{view === "messages" ? "Sync messages now" : "Sync comments now"}</Button>
        </form>
      </div>

      <FieldError message={params.error} />
      {params.msg && <p className="rounded-xl bg-blue-50 px-3 py-2 text-sm text-blue-800">{params.msg}</p>}
      {accounts.length === 0 && (
        <Card><p className="text-sm text-slate-600">
          No connected Facebook/Instagram accounts for {client.name} yet.{" "}
          <Link href="/dashboard/accounts" className="font-semibold text-brand-700 hover:underline">Connect Meta</Link>{" "}
          — accounts connected before the comments update should reconnect once to grant comment permissions.
        </p></Card>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2.5">
        <Link href={href({ view: "", lead: "", page: "1", conversationId: "" })}
          className={`flex items-center gap-2 rounded-2xl px-5 py-3 text-sm font-bold shadow-sm transition ${view === "comments" && !leadOnly ? "bg-white text-blue-700 ring-2 ring-blue-500" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:ring-blue-200"}`}>
          💬 Comments
          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${view === "comments" && !leadOnly ? "bg-blue-600 text-white" : "bg-blue-50 text-blue-700"}`}>{totalCount}</span>
        </Link>
        <Link href={href({ view: "messages", lead: "", page: "1", commentId: "" })}
          className={`flex items-center gap-2 rounded-2xl px-5 py-3 text-sm font-bold shadow-sm transition ${view === "messages" ? "bg-white text-blue-700 ring-2 ring-blue-500" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:ring-blue-200"}`}>
          ✈ Messages
          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${view === "messages" ? "bg-blue-600 text-white" : "bg-blue-50 text-blue-700"}`}>{convTotal}</span>
          {convUnread > 0 && <span className="rounded-full bg-pink-500 px-2 py-0.5 text-xs font-bold text-white">{convUnread} unread</span>}
        </Link>
        <Link href={href({ view: "", lead: "1", page: "1", conversationId: "" })}
          className={`flex items-center gap-2 rounded-2xl px-5 py-3 text-sm font-bold shadow-sm transition ${view === "comments" && leadOnly ? "bg-white text-blue-700 ring-2 ring-blue-500" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:ring-blue-200"}`}>
          👥 Leads
          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${view === "comments" && leadOnly ? "bg-blue-600 text-white" : "bg-blue-50 text-blue-700"}`}>{leadTotal}</span>
        </Link>
      </div>

      {view === "messages" ? (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <Card className="p-0">
            <div className="space-y-2 border-b border-slate-100 p-3">
              <form method="get" action="/dashboard/inbox" className="flex items-center gap-2">
                <input type="hidden" name="view" value="messages" />
                {platform && <input type="hidden" name="platform" value={platform} />}
                <input name="q" defaultValue={q} placeholder="Search conversations…"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm outline-none placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
                <button type="submit" className="rounded-xl bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700">Search</button>
              </form>
              <div className="flex flex-wrap items-center gap-2">
              {([["", "All"], ["facebook", "Messenger"], ["instagram", "Instagram"]] as const).map(([v, label]) => (
                <Link key={label} href={href({ view: "messages", platform: v, conversationId: "" })}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset transition ${platform === v ? "bg-blue-600 text-white ring-blue-600" : "bg-white text-slate-600 ring-slate-200 hover:ring-blue-200"}`}>
                  {label}
                </Link>
              ))}
              {([["", "All status"], ["open", "Open"], ["resolved", "Resolved"]] as const).map(([v, label]) => (
                <Link key={label} href={href({ view: "messages", status: v, conversationId: "" })}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset transition ${status === v ? "bg-blue-600 text-white ring-blue-600" : "bg-white text-slate-600 ring-slate-200 hover:ring-blue-200"}`}>
                  {label}
                </Link>
              ))}
              </div>
            </div>
            {conversations.length === 0 ? (
              <p className="p-5 text-sm text-slate-500">
                No Messenger / Instagram conversations yet.{" "}
                {accounts.length > 0
                  ? "Use “Sync messages now” to pull recent conversations from Meta, or wait for webhook messages. Accounts connected before messaging permissions were added must reconnect once (Accounts page)."
                  : ""}
              </p>
            ) : (
              <ul className="divide-y divide-slate-50">
                {conversations.map((c) => (
                  <li key={c.id}>
                    <Link href={href({ view: "messages", conversationId: c.id })}
                      className={`relative flex gap-3 px-4 py-3.5 transition hover:bg-slate-50 ${selectedConv?.id === c.id ? "bg-blue-50/70" : ""}`}>
                      {selectedConv?.id === c.id && <span className="absolute inset-y-0 left-0 w-1 bg-blue-600" aria-hidden />}
                      {c.unreadCount > 0 && <span className="mt-5 h-2 w-2 shrink-0 rounded-full bg-blue-600" aria-label="Unread" />}
                      <Avatar name={c.participantName} platform={c.platform === "instagram" ? "instagram" : "facebook"} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate font-bold text-slate-900">{c.participantName}</span>
                          <PlatformIcon platform={c.platform === "instagram" ? "instagram" : "facebook"} />
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                            {c.platform === "instagram" ? "Instagram DM" : "Messenger"}
                          </span>
                          {c.unreadCount > 0 && (
                            <span className="rounded-full bg-pink-500 px-2 py-0.5 text-[11px] font-bold text-white">{c.unreadCount}</span>
                          )}
                          <span className="ml-auto shrink-0 text-xs text-slate-400">
                            {c.lastMessageAt ? relativeTime(c.lastMessageAt) : ""}
                          </span>
                        </span>
                        <span className="mt-0.5 line-clamp-1 block text-sm text-slate-600" lang="bn">
                          {c.lastMessagePreview || <span className="italic text-slate-400">(no messages synced yet)</span>}
                        </span>
                        <span className="mt-1.5 flex items-center gap-2">
                          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${c.status === "resolved" ? STATUS_BADGE.resolved : STATUS_BADGE.open}`}>
                            {c.status === "resolved" ? "Resolved" : "Open"}
                          </span>
                          <span className="truncate text-xs text-slate-400">{c.socialAccount.name}</span>
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            {!selectedConv ? (
              <p className="text-sm text-slate-500">Select a conversation to reply.</p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Avatar name={selectedConv.participantName} platform={selectedConv.platform === "instagram" ? "instagram" : "facebook"} size="h-12 w-12 text-lg" />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 font-bold text-slate-900">
                      <span className="truncate">{selectedConv.participantName}</span>
                      <PlatformIcon platform={selectedConv.platform === "instagram" ? "instagram" : "facebook"} />
                    </p>
                    <p className="text-xs text-slate-400">
                      {selectedConv.platform === "instagram" ? "Instagram DM" : "Messenger"} · {selectedConv.socialAccount.name}
                      {selectedConv.lastInboundAt
                        ? ` · last message from them ${relativeTime(selectedConv.lastInboundAt)}`
                        : " · no inbound message yet"}
                    </p>
                  </div>
                  {selectedConv.unreadCount > 0 && (
                    <form action={conversationModerationAction}>
                      {hiddenReturn}
                      <button type="submit" name="intent" value="read" disabled={!canEdit}
                        className="rounded-full bg-slate-100 px-3.5 py-1.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-200 disabled:opacity-50">
                        Mark read
                      </button>
                    </form>
                  )}
                  <form action={conversationModerationAction}>
                    {hiddenReturn}
                    <button type="submit" name="intent" value={selectedConv.status === "resolved" ? "reopen" : "resolve"}
                      disabled={!canEdit}
                      className="rounded-full bg-blue-50 px-3.5 py-1.5 text-sm font-semibold text-blue-700 transition hover:bg-blue-100 disabled:opacity-50">
                      {selectedConv.status === "resolved" ? "Reopen" : "Mark as resolved"}
                    </button>
                  </form>
                </div>

                <div className="max-h-[480px] space-y-2 overflow-y-auto pr-1">
                  {convMessages.length === 0 ? (
                    <p className="text-sm text-slate-500">No messages stored for this conversation yet — sync messages to pull the thread from Meta.</p>
                  ) : convMessages.map((m) => (
                    <div key={m.id} className={m.direction === "outbound" ? "ml-auto max-w-[92%] rounded-2xl rounded-tr-md bg-blue-600 px-4 py-3 text-white" : "max-w-[92%] rounded-2xl rounded-tl-md bg-slate-100 px-4 py-3"}>
                      <p className="whitespace-pre-wrap text-sm" lang="bn">{m.text || "(attachment)"}</p>
                      <p className={`mt-1 text-[11px] ${m.direction === "outbound" ? "text-blue-100" : "text-slate-400"}`}>
                        {m.direction === "outbound" ? (m.senderName ?? selectedConv.socialAccount.name) : selectedConv.participantName}
                        {" · "}{formatDateTimeInTimeZone(m.providerCreatedAt, timeZone)}
                      </p>
                    </div>
                  ))}
                </div>

                {replyWindow && !replyWindow.open && (
                  <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-inset ring-amber-100">
                    {replyWindow.error}
                  </p>
                )}
                {replyWindow?.open && replyWindow.closesAt && (
                  <p className="text-xs text-slate-400">
                    Meta 24-hour reply window open until {formatDateTimeInTimeZone(replyWindow.closesAt, timeZone)} ({timeZone}).
                  </p>
                )}
                <form action={replyMessageAction} className="space-y-2">
                  {hiddenReturn}
                  <Label htmlFor="messageReplyText">Reply as {selectedConv.socialAccount.name}</Label>
                  <textarea id="messageReplyText" name="replyText" rows={3} maxLength={2000}
                    disabled={!canEdit || !replyWindow?.open}
                    placeholder={replyWindow?.open ? "Write a reply…" : "Reply window closed — see note above"}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm outline-none placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50" />
                  <div className="flex justify-end">
                    <Button type="submit" disabled={!canEdit || !replyWindow?.open}>Send reply</Button>
                  </div>
                </form>
              </div>
            )}
          </Card>
        </div>
      ) : (
      <>

      {/* Stat cards — real counts + real 7-day charts */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((s) => (
          <Link key={s.label} href={s.href} title="Chart: real last 7 days"
            className="flex items-end justify-between gap-2 rounded-[18px] border border-white/80 bg-white p-5 shadow-[0_18px_40px_-24px_rgba(30,64,175,0.35)] transition hover:-translate-y-0.5">
            <div>
              <span className={`mb-2 flex h-10 w-10 items-center justify-center rounded-xl text-base ${s.chip}`} aria-hidden>{s.icon}</span>
              <p className="text-[26px] font-extrabold leading-none text-slate-900">{s.value}</p>
              <p className="mt-1 text-sm text-slate-500">{s.label}</p>
            </div>
            {s.chart}
          </Link>
        ))}
      </div>

      {/* Filters / List / Detail */}
      <div className="grid items-start gap-5 xl:grid-cols-[230px_minmax(0,1fr)_minmax(0,1.05fr)]">
        <Card className="p-4">
          <h2 className="text-base font-bold text-slate-900">Filters</h2>
          <p className="mb-1.5 mt-4 text-sm font-bold text-slate-800">Status</p>
          <div className="space-y-0.5">
            <Link href={href({ status: "", page: "1" })} className={filterRow(!status)}>
              <span aria-hidden>💬</span> All Comments <span className="ml-auto text-xs text-slate-400">{totalCount}</span>
            </Link>
            {(["open", "replied", "hidden", "resolved"] as const).map((st) => (
              <Link key={st} href={href({ status: st, page: "1" })} className={filterRow(status === st)}>
                <span aria-hidden>{st === "open" ? "🔴" : st === "replied" ? "↩" : st === "hidden" ? "🙈" : "✅"}</span>
                {STATUS_LABEL[st]} <span className="ml-auto text-xs text-slate-400">{byStatus[st] ?? 0}</span>
              </Link>
            ))}
          </div>
          <p className="mb-1.5 mt-5 text-sm font-bold text-slate-800">Platform</p>
          <div className="space-y-0.5">
            <Link href={href({ platform: "facebook", page: "1" })} className={filterRow(platform === "facebook")}>
              <PlatformIcon platform="facebook" /> Facebook <span className="ml-auto text-xs text-slate-400">{byPlatform.facebook ?? 0}</span>
            </Link>
            <Link href={href({ platform: "instagram", page: "1" })} className={filterRow(platform === "instagram")}>
              <PlatformIcon platform="instagram" /> Instagram <span className="ml-auto text-xs text-slate-400">{byPlatform.instagram ?? 0}</span>
            </Link>
            <Link href={href({ platform: "", page: "1" })} className={filterRow(!platform)}>
              <span aria-hidden>▦</span> All Platforms <span className="ml-auto text-xs text-slate-400">{totalCount}</span>
            </Link>
          </div>
          <p className="mb-1.5 mt-5 text-sm font-bold text-slate-800">Date Range</p>
          <div className="flex flex-wrap gap-1.5">
            {([["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["all", "All time"]] as const).map(([v, label]) => (
              <Link key={v} href={href({ range: v, page: "1" })}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset transition ${range === v ? "bg-blue-600 text-white ring-blue-600" : "bg-white text-slate-600 ring-slate-200 hover:ring-blue-200"}`}>
                {label}
              </Link>
            ))}
          </div>
          <Link href="/dashboard/inbox"
            className="mt-5 flex items-center justify-center gap-2 rounded-xl bg-blue-50 px-3 py-2.5 text-sm font-semibold text-blue-700 transition hover:bg-blue-100">
            ↻ Clear Filters
          </Link>
        </Card>

        <Card className="p-0">
          <form method="get" action="/dashboard/inbox" className="flex items-center gap-2 border-b border-slate-100 p-3">
            {platform && <input type="hidden" name="platform" value={platform} />}
            {status && <input type="hidden" name="status" value={status} />}
            {leadOnly && <input type="hidden" name="lead" value="1" />}
            {range !== "30" && <input type="hidden" name="range" value={range} />}
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden>⌕</span>
              <input name="q" defaultValue={q} placeholder="Search comments…"
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm shadow-sm outline-none placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
            </div>
            <select name="sort" defaultValue={sort} aria-label="Sort comments"
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-sm shadow-sm outline-none focus:border-blue-400">
              <option value="new">Newest first</option>
              <option value="old">Oldest first</option>
            </select>
            <button type="submit" className="rounded-xl bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700">Search</button>
          </form>

          {comments.length === 0 ? (
            <p className="p-5 text-sm text-slate-500">
              No comments match these filters.{" "}
              {accounts.length > 0 ? "Use “Sync comments now” to pull recent comments from Meta, or wait for webhooks." : ""}
            </p>
          ) : (
            <ul className="divide-y divide-slate-50">
              {comments.map((c) => (
                <li key={c.id}>
                  <Link href={href({ commentId: c.id })}
                    className={`relative flex gap-3 px-4 py-3.5 transition hover:bg-slate-50 ${selected?.id === c.id ? "bg-blue-50/70" : ""}`}>
                    {selected?.id === c.id && <span className="absolute inset-y-0 left-0 w-1 bg-blue-600" aria-hidden />}
                    {c.status === "open" && <span className="mt-5 h-2 w-2 shrink-0 rounded-full bg-blue-600" aria-label="Unread" />}
                    <Avatar name={c.authorName} platform={c.provider} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate font-bold text-slate-900">{c.authorName}</span>
                        <PlatformIcon platform={c.provider} />
                        {c.isLead && <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-bold text-orange-800">Lead</span>}
                        <span className="ml-auto shrink-0 text-xs text-slate-400" title={formatDateTimeInTimeZone(c.providerCreatedAt, timeZone)}>
                          {relativeTime(c.providerCreatedAt)}
                        </span>
                      </span>
                      <span className="mt-0.5 line-clamp-1 block text-sm text-slate-600" lang="bn">
                        {c.text || <span className="italic text-slate-400">(no text)</span>}
                      </span>
                      <span className="mt-1.5 flex items-center gap-2">
                        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${STATUS_BADGE[c.status]}`}>
                          {STATUS_LABEL[c.status]}
                        </span>
                        <span className="truncate text-xs text-slate-400">
                          {c.socialAccount.name}
                          {c.assignedTo ? ` · ${c.assignedTo.name ?? c.assignedTo.email}` : ""}
                        </span>
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm text-slate-500">
            <span>
              {filteredCount === 0 ? "Showing 0" : `Showing ${(safePage - 1) * PAGE_SIZE + 1}–${Math.min(safePage * PAGE_SIZE, filteredCount)} of ${filteredCount}`}
            </span>
            <span className="flex items-center gap-1.5">
              <Link aria-disabled={safePage <= 1} href={href({ page: String(Math.max(1, safePage - 1)) })}
                className={`rounded-lg px-2.5 py-1.5 ring-1 ring-slate-200 ${safePage <= 1 ? "pointer-events-none opacity-40" : "hover:bg-slate-50"}`}>‹</Link>
              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .filter((n) => n === 1 || n === totalPages || Math.abs(n - safePage) <= 1)
                .map((n, i, arr) => (
                  <span key={n} className="flex items-center gap-1.5">
                    {i > 0 && arr[i - 1] < n - 1 && <span className="text-slate-300">…</span>}
                    <Link href={href({ page: String(n) })}
                      className={`rounded-lg px-3 py-1.5 font-semibold ${n === safePage ? "bg-blue-600 text-white" : "ring-1 ring-slate-200 hover:bg-slate-50"}`}>{n}</Link>
                  </span>
                ))}
              <Link aria-disabled={safePage >= totalPages} href={href({ page: String(Math.min(totalPages, safePage + 1)) })}
                className={`rounded-lg px-2.5 py-1.5 ring-1 ring-slate-200 ${safePage >= totalPages ? "pointer-events-none opacity-40" : "hover:bg-slate-50"}`}>›</Link>
            </span>
          </div>
        </Card>

        <Card>
          {!selected ? (
            <p className="text-sm text-slate-500">Select a comment to reply.</p>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <Avatar name={selected.authorName} platform={selected.provider} size="h-12 w-12 text-lg" />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 font-bold text-slate-900">
                    <span className="truncate">{selected.authorName}</span>
                    <PlatformIcon platform={selected.provider} />
                    {selected.isLead && <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-bold text-orange-800">Lead{selected.leadReason ? `: ${selected.leadReason}` : ""}</span>}
                  </p>
                  <p className="text-xs text-slate-400">
                    {relativeTime(selected.providerCreatedAt)} · {formatDateTimeInTimeZone(selected.providerCreatedAt, timeZone)} · {selected.socialAccount.name}
                  </p>
                </div>
                <form action={commentModerationAction}>
                  {hiddenReturn}
                  <button type="submit" name="intent" value={selected.status === "resolved" ? "reopen" : "resolve"}
                    disabled={!canEdit}
                    className="rounded-full bg-blue-50 px-3.5 py-1.5 text-sm font-semibold text-blue-700 transition hover:bg-blue-100 disabled:opacity-50">
                    {selected.status === "resolved" ? "Reopen" : "Mark as resolved"}
                  </button>
                </form>
                <details className="relative">
                  <summary className="flex h-8 w-8 cursor-pointer list-none items-center justify-center rounded-full text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50" aria-label="More actions">···</summary>
                  <div className="absolute right-0 z-10 mt-2 w-52 space-y-1 rounded-2xl border border-slate-100 bg-white p-2 shadow-lg">
                    {selected.permalink && (
                      <a href={selected.permalink} target="_blank" rel="noreferrer"
                        className="block rounded-xl px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">View on Meta ↗</a>
                    )}
                    <form action={commentModerationAction}>
                      {hiddenReturn}
                      <button type="submit" name="intent" value="lead" disabled={!canEdit}
                        className="w-full rounded-xl px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                        {selected.isLead ? "Remove lead flag" : "Flag as lead"}
                      </button>
                    </form>
                    <form action={commentModerationAction}>
                      {hiddenReturn}
                      <button type="submit" name="intent" value="hide"
                        disabled={!canManage || selected.status === "hidden"}
                        title={!canManage ? "Manager role required" : undefined}
                        className="w-full rounded-xl px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50 disabled:opacity-50">
                        Hide comment
                      </button>
                    </form>
                  </div>
                </details>
              </div>

              <div className="max-w-[92%] rounded-2xl rounded-tl-md bg-slate-100 px-4 py-3">
                <p className="whitespace-pre-wrap text-sm text-slate-800" lang="bn">{selected.text || "(no text)"}</p>
                <p className="mt-1 text-[11px] text-slate-400">{relativeTime(selected.providerCreatedAt)} · post {selected.providerPostId}</p>
              </div>
              {threadReplies.length > 0 && (
                <ul className="space-y-2">
                  {threadReplies.map((r) => (
                    <li key={r.id} className="ml-auto max-w-[92%] rounded-2xl rounded-tr-md bg-blue-50 px-4 py-3">
                      <p className="text-xs font-semibold text-slate-700">{r.authorName} <span className="font-normal text-slate-400">· {relativeTime(r.providerCreatedAt)}</span></p>
                      <p className="whitespace-pre-wrap text-sm text-slate-800" lang="bn">{r.text}</p>
                    </li>
                  ))}
                </ul>
              )}

              <InboxReplyForm
                key={selected.id}
                commentId={selected.id}
                savedReplies={savedReplies.map((r) => ({ id: r.id, title: r.title, body: r.body, category: r.category }))}
                canReply={canEdit}
                returnParams={{ ...returnParams, page: String(safePage) }}
                internalNote={selected.internalNote}
                initialTab={params.tab ?? "reply"}
              />

              <form action={commentModerationAction} className="flex items-end gap-2 border-t border-slate-100 pt-3">
                {hiddenReturn}
                <div className="flex-1">
                  <Label htmlFor="assigneeId">Assign to</Label>
                  <select id="assigneeId" name="assigneeId" defaultValue={selected.assignedToId ?? ""}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-blue-400">
                    <option value="">Unassigned</option>
                    {members.map((m) => (
                      <option key={m.user.id} value={m.user.id}>{m.user.name ?? m.user.email} ({m.role})</option>
                    ))}
                  </select>
                </div>
                <Button type="submit" name="intent" value="assign" variant="secondary" disabled={!canEdit}>Assign</Button>
              </form>
            </div>
          )}
        </Card>
      </div>
      </>
      )}
    </div>
  );
}
