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
  const view = params.view === "week" ? "week" : params.view === "quarter" ? "quarter" : "month";
  const todayKey = dateKeyInTimeZone(new Date(), timeZone);
  const anchorKey = params.date && parseDateKey(params.date) ? params.date : todayKey;
  const anchor = parseDateKey(anchorKey)!;
  const statusFilter = STATUS_FILTERS.some((f) => f.value === params.status)
    ? (params.status as PostStatus | "")
    : "";

  const quarterMonths =
    view === "quarter"
      ? [0, 1, 2].map((offset) => {
          const total = anchor.year * 12 + (anchor.month - 1) + offset;
          const year = Math.floor(total / 12);
          const month = (total % 12) + 1;
          return {
            year,
            month,
            label: new Intl.DateTimeFormat("en-GB", {
              month: "long",
              year: "numeric",
              timeZone,
            }).format(new Date(Date.UTC(year, month - 1, 15))),
            cells: monthGrid(year, month),
          };
        })
      : [];
  const cells =
    view === "month"
      ? monthGrid(anchor.year, anchor.month)
      : view === "quarter"
        ? quarterMonths.flatMap((m) => m.cells)
        : weekDateKeys(anchorKey).map((dateKey) => ({
            dateKey,
            day: parseDateKey(dateKey)!.day,
            inMonth: true,
          }));
  const { start, end } = dateKeysRangeUtc(cells.map((c) => c.dateKey), timeZone);

  const [posts, reviewPosts, futureScheduled] = await Promise.all([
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
    prisma.post.findMany({
      where: {
        workspaceId: workspace.id,
        clientId: client.id,
        status: { in: ["scheduled", "publishing"] },
        scheduledAt: { gte: new Date() },
      },
      select: { scheduledAt: true },
      orderBy: { scheduledAt: "asc" },
      take: 500,
    }),
  ]);

  // Buffer / runway (Phase 1): real scheduled counts, no estimates.
  const nowMs = Date.now();
  const futureTimes = futureScheduled
    .map((p) => p.scheduledAt?.getTime())
    .filter((t): t is number => typeof t === "number");
  const withinDays = (days: number) =>
    futureTimes.filter((t) => t <= nowMs + days * 86_400_000).length;
  const runwayDays =
    futureTimes.length > 0
      ? Math.floor((futureTimes[futureTimes.length - 1] - nowMs) / 86_400_000)
      : 0;
  const scheduledDayKeys = new Set(
    futureTimes.map((t) => dateKeyInTimeZone(new Date(t), timeZone)),
  );
  const gapDaysNext14 = Array.from({ length: 14 }, (_, i) =>
    addDaysToDateKey(todayKey, i),
  ).filter((key) => !scheduledDayKeys.has(key));

  const postsByDay = new Map<string, typeof posts>();
  for (const post of posts) {
    if (!post.scheduledAt) continue;
    const key = dateKeyInTimeZone(post.scheduledAt, timeZone);
    const list = postsByDay.get(key) ?? [];
    list.push(post);
    postsByDay.set(key, list);
  }

  const heading =
    view === "quarter"
      ? `${quarterMonths[0].label} — ${quarterMonths[2].label}`
      : view === "month"
      ? new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone }).format(
          new Date(Date.UTC(anchor.year, anchor.month - 1, 15)),
        )
      : `Week of ${cells[0].dateKey}`;

  const shift = (amount: number) => {
    if (view === "week") return addDaysToDateKey(anchorKey, amount * 7);
    const month = anchor.month + amount * (view === "quarter" ? 3 : 1);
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
          <Link href={href({ view: "quarter" })} className={`${navLink} ${view === "quarter" ? "bg-brand-50 font-bold text-brand-800" : ""}`}>3 months</Link>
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

      <Card>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <span className="font-bold">Schedule buffer</span>
          <span>Next 3 days: <strong>{withinDays(3)}</strong> posts</span>
          <span>Next 7 days: <strong>{withinDays(7)}</strong></span>
          <span>Next 30 days: <strong>{withinDays(30)}</strong></span>
          <span>Next 90 days: <strong>{withinDays(90)}</strong></span>
          <span>Runway: <strong>{runwayDays} days</strong></span>
          <span className={gapDaysNext14.length > 0 ? "text-amber-700" : "text-emerald-700"}>
            {gapDaysNext14.length === 0
              ? "Every day covered for 14 days ✓"
              : `${gapDaysNext14.length} empty day(s) in next 14: ${gapDaysNext14.slice(0, 5).join(", ")}${gapDaysNext14.length > 5 ? "…" : ""}`}
          </span>
        </div>
      </Card>

      <FieldError message={params.error} />
      {params.batch && (
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">{params.batch}</p>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card className="overflow-x-auto p-3">
          {view === "quarter" ? (
            <div className="grid gap-4 lg:grid-cols-3">
              {quarterMonths.map((m) => (
                <div key={`${m.year}-${m.month}`}>
                  <h3 className="mb-2 text-sm font-bold">{m.label}</h3>
                  <div className="grid grid-cols-7 gap-1">
                    {WEEKDAYS.map((day) => (
                      <div key={day} className="text-center text-[10px] font-bold text-slate-500">{day}</div>
                    ))}
                    {m.cells.map((cell) => {
                      const count = (postsByDay.get(cell.dateKey) ?? []).length;
                      return (
                        <Link
                          key={cell.dateKey}
                          href={href({ view: "month", date: cell.dateKey })}
                          title={`${cell.dateKey}: ${count} post(s)`}
                          className={`rounded-lg border p-1 text-center text-xs ${
                            cell.dateKey === todayKey
                              ? "border-brand-400 bg-brand-50 font-bold"
                              : count > 0
                                ? "border-emerald-200 bg-emerald-50"
                                : "border-slate-200 bg-white"
                          } ${cell.inMonth ? "" : "opacity-40"}`}
                        >
                          {cell.day}
                          {count > 0 ? <span className="block text-[10px] font-bold text-emerald-700">{count} post{count === 1 ? "" : "s"}</span> : null}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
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
          )}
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
