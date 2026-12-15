import Link from "next/link";
import type { PostStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { EDITOR_ROLES, MANAGER_ROLES, getActiveContext } from "@/lib/tenant";
import {
  addDaysToDateKey,
  dateKeyInTimeZone,
  dateKeysRangeUtc,
  formatDateTimeInTimeZone,
  formatTimeInTimeZone,
  monthGrid,
  parseDateKey,
  toDateKey,
  weekDateKeys,
} from "@/lib/time";
import { BatchReview } from "@/components/batch-review";
import { Card, FieldError } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-slate-200 text-slate-700",
  in_review: "bg-amber-100 text-amber-800",
  approved: "bg-teal-100 text-teal-800",
  scheduled: "bg-blue-100 text-blue-800",
  publishing: "bg-purple-100 text-purple-800",
  published: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-700",
  failed: "bg-red-100 text-red-700",
  cancelled: "bg-slate-200 text-slate-500",
  needs_reauthorization: "bg-amber-100 text-amber-800",
};

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "scheduled", label: "Scheduled" },
  { value: "in_review", label: "In review" },
  { value: "draft", label: "Drafts" },
  { value: "published", label: "Published" },
  { value: "failed", label: "Failed" },
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Content calendar (M5): month/week views of the active client's posts
 * in the client timezone, plus the weekly batch-approval side panel
 * (draft / in-review posts, including unscheduled ones).
 */
export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string;
    date?: string;
    status?: string;
    error?: string;
    batch?: string;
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
        <h1 className="text-2xl font-extrabold tracking-tight">Calendar</h1>
        <Card>
          <p className="text-sm text-slate-600">
            Add a client first — the calendar shows one brand at a time.{" "}
            <Link href="/dashboard/clients" className="font-semibold text-brand-700 hover:underline">
              Go to Clients
            </Link>
          </p>
        </Card>
      </div>
    );
  }

  const timeZone = client.timezone;
  const view = params.view === "week" ? "week" : "month";
  const todayKey = dateKeyInTimeZone(new Date(), timeZone);
  const anchorKey = params.date && parseDateKey(params.date) ? params.date : todayKey;
  const anchor = parseDateKey(anchorKey)!;
  const statusFilter = STATUS_FILTERS.some((f) => f.value === params.status)
    ? (params.status as PostStatus | "")
    : "";

  const cells =
    view === "month"
      ? monthGrid(anchor.year, anchor.month)
      : weekDateKeys(anchorKey).map((dateKey) => ({
          dateKey,
          day: parseDateKey(dateKey)!.day,
          inMonth: true,
        }));
  const { start, end } = dateKeysRangeUtc(cells.map((c) => c.dateKey), timeZone);

  const [posts, reviewPosts] = await Promise.all([
    prisma.post.findMany({
      where: {
        workspaceId: workspace.id,
        clientId: client.id,
        scheduledAt: { gte: start, lt: end },
        ...(statusFilter ? { status: statusFilter } : {}),
      },
      include: {
        destinations: { include: { socialAccount: { select: { platform: true } } } },
      },
      orderBy: { scheduledAt: "asc" },
    }),
    prisma.post.findMany({
      where: {
        workspaceId: workspace.id,
        clientId: client.id,
        status: { in: ["draft", "in_review"] },
      },
      include: {
        destinations: {
          include: { socialAccount: { select: { platform: true, name: true } } },
        },
      },
      orderBy: { createdAt: "asc" },
      take: 100,
    }),
  ]);

  const postsByDay = new Map<string, typeof posts>();
  for (const post of posts) {
    if (!post.scheduledAt) continue;
    const key = dateKeyInTimeZone(post.scheduledAt, timeZone);
    const list = postsByDay.get(key) ?? [];
    list.push(post);
    postsByDay.set(key, list);
  }

  const heading =
    view === "month"
      ? new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone }).format(
          new Date(Date.UTC(anchor.year, anchor.month - 1, 15)),
        )
      : `Week of ${cells[0].dateKey}`;

  const shift = (amount: number) => {
    if (view === "week") return addDaysToDateKey(anchorKey, amount * 7);
    const month = anchor.month + amount;
    const year = anchor.year + Math.floor((month - 1) / 12);
    const normalizedMonth = (((month - 1) % 12) + 12) % 12 + 1;
    return toDateKey(year, normalizedMonth, 1);
  };
  const href = (overrides: { view?: string; date?: string; status?: string }) => {
    const search = new URLSearchParams({
      view: overrides.view ?? view,
      date: overrides.date ?? anchorKey,
      status: overrides.status ?? statusFilter,
    });
    return `/dashboard/calendar?${search.toString()}`;
  };
  const navLink =
    "rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-card transition hover:bg-slate-50";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Calendar · {client.name}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {heading} · {timeZone} · queue {client.queueTimes.join(", ")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={href({ date: shift(-1) })} className={navLink}>← Prev</Link>
          <Link href={href({ date: todayKey })} className={navLink}>Today</Link>
          <Link href={href({ date: shift(1) })} className={navLink}>Next →</Link>
          <Link href={href({ view: "month" })} className={`${navLink} ${view === "month" ? "bg-brand-50 font-bold text-brand-800" : ""}`}>Month</Link>
          <Link href={href({ view: "week" })} className={`${navLink} ${view === "week" ? "bg-brand-50 font-bold text-brand-800" : ""}`}>Week</Link>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {STATUS_FILTERS.map((filter) => (
          <Link
            key={filter.value || "all"}
            href={href({ status: filter.value })}
            className={`rounded-full px-3 py-1 text-sm font-medium ${
              statusFilter === filter.value
                ? "bg-brand-600 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            {filter.label}
          </Link>
        ))}
      </div>

      <FieldError message={params.error} />
      {params.batch && (
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">{params.batch}</p>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card className="overflow-x-auto p-3">
          <div className="grid min-w-[640px] grid-cols-7 gap-1">
            {WEEKDAYS.map((day) => (
              <div key={day} className="px-2 py-1 text-center text-xs font-bold text-slate-500">{day}</div>
            ))}
            {cells.map((cell) => {
              const dayPosts = postsByDay.get(cell.dateKey) ?? [];
              return (
                <div
                  key={cell.dateKey}
                  className={`min-h-24 rounded-xl border bg-white p-1.5 shadow-card ${
                    cell.dateKey === todayKey ? "border-brand-400 bg-brand-50/60 ring-1 ring-brand-100" : "border-slate-200/80"
                  } ${cell.inMonth ? "" : "opacity-45"}`}
                >
                  <p className="text-xs font-bold text-slate-600">{cell.day}</p>
                  <div className="mt-1 space-y-1">
                    {dayPosts.map((post) => (
                      <Link
                        key={post.id}
                        href={`/dashboard/composer?postId=${post.id}`}
                        title={`${post.title} (${post.status})`}
                        className={`block truncate rounded-lg px-1.5 py-1 text-xs font-medium hover:underline ${STATUS_STYLES[post.status] ?? "bg-slate-100 text-slate-700"}`}
                      >
                        {post.scheduledAt ? formatTimeInTimeZone(post.scheduledAt, timeZone) : ""}{" "}
                        {post.destinations
                          .map((d) => (d.socialAccount.platform === "facebook" ? "F" : "IG"))
                          .join("·")}{" "}
                        {post.title}
                      </Link>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card>
          <BatchReview
            clientId={client.id}
            clientName={client.name}
            queueTimesLabel={`${client.queueTimes.join(", ")} (${timeZone})`}
            canManage={MANAGER_ROLES.includes(membership.role)}
            canEdit={EDITOR_ROLES.includes(membership.role)}
            returnParams={{ view, date: anchorKey, status: statusFilter }}
            posts={reviewPosts.map((post) => ({
              id: post.id,
              title: post.title,
              status: post.status,
              scheduledLabel: post.scheduledAt
                ? formatDateTimeInTimeZone(post.scheduledAt, timeZone)
                : null,
              destinationsLabel: post.destinations
                .map((d) => `${d.socialAccount.platform === "facebook" ? "FB" : "IG"} ${d.socialAccount.name}`)
                .join(", "),
            }))}
          />
        </Card>
      </div>
    </div>
  );
}
