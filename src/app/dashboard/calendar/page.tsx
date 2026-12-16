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

/** Chip / legend styling per status category (exact-design palette). */
const CATEGORY: Record<
  string,
  { chip: string; dot: string; label: string }
> = {
  scheduled: { chip: "bg-emerald-50 text-emerald-700 ring-emerald-100", dot: "bg-emerald-500", label: "Scheduled" },
  publishing: { chip: "bg-emerald-50 text-emerald-700 ring-emerald-100", dot: "bg-emerald-500", label: "Publishing" },
  approved: { chip: "bg-teal-50 text-teal-700 ring-teal-100", dot: "bg-teal-500", label: "Approved" },
  in_review: { chip: "bg-violet-50 text-violet-700 ring-violet-100", dot: "bg-violet-500", label: "In review" },
  draft: { chip: "bg-blue-50 text-blue-700 ring-blue-100", dot: "bg-blue-500", label: "Draft" },
  published: { chip: "bg-sky-50 text-sky-700 ring-sky-100", dot: "bg-sky-400", label: "Published" },
  failed: { chip: "bg-red-50 text-red-600 ring-red-100", dot: "bg-red-500", label: "Failed" },
  rejected: { chip: "bg-red-50 text-red-600 ring-red-100", dot: "bg-red-400", label: "Rejected" },
  cancelled: { chip: "bg-slate-100 text-slate-500 ring-slate-200", dot: "bg-slate-400", label: "Cancelled" },
  needs_reauthorization: { chip: "bg-amber-50 text-amber-700 ring-amber-100", dot: "bg-amber-500", label: "Needs reauthorization" },
};
const LEGEND = ["scheduled", "in_review", "draft", "published", "failed"];

const STATUS_FILTERS: { value: string; label: string; icon: string }[] = [
  { value: "", label: "All", icon: "" },
  { value: "scheduled", label: "Scheduled", icon: "M7 3v3m10-3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" },
  { value: "in_review", label: "In review", icon: "M12 7v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z" },
  { value: "draft", label: "Drafts", icon: "M7 3h7l4 4v14H7zM14 3v4h4" },
  { value: "published", label: "Published", icon: "M5 12l4 4L19 6M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z" },
  { value: "failed", label: "Failed", icon: "M12 4L2.5 20h19L12 4zm0 6v4m0 3h.01" },
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function Ico({ d, className = "h-4 w-4" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/**
 * Content calendar (M5 + exact-design): month/week/3-month views of the
 * active client's posts in the client timezone, real stat counts, and
 * the batch-approval / upcoming / quick-actions side rail.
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

  const monthLabel = (year: number, month: number) =>
    new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone }).format(
      new Date(Date.UTC(year, month - 1, 15)),
    );

  const quarterMonths =
    view === "quarter"
      ? [0, 1, 2].map((offset) => {
          const total = anchor.year * 12 + (anchor.month - 1) + offset;
          const year = Math.floor(total / 12);
          const month = (total % 12) + 1;
          return { year, month, label: monthLabel(year, month), cells: monthGrid(year, month) };
        })
      : [];
  const monthCells = monthGrid(anchor.year, anchor.month);
  // Drop a trailing all-next-month week (reference shows 5 rows when enough).
  while (monthCells.length > 35 && monthCells.slice(-7).every((c) => !c.inMonth)) {
    monthCells.length -= 7;
  }
  const cells =
    view === "month"
      ? monthCells
      : view === "quarter"
        ? quarterMonths.flatMap((m) => m.cells)
        : weekDateKeys(anchorKey).map((dateKey) => ({
            dateKey,
            day: parseDateKey(dateKey)!.day,
            inMonth: true,
          }));
  const { start, end } = dateKeysRangeUtc(cells.map((c) => c.dateKey), timeZone);

  // Real stat ranges: anchor month vs previous month (client timezone).
  const anchorMonthCells = monthGrid(anchor.year, anchor.month).filter((c) => c.inMonth);
  const monthRange = dateKeysRangeUtc(anchorMonthCells.map((c) => c.dateKey), timeZone);
  const prevTotal = anchor.year * 12 + (anchor.month - 2);
  const prevYear = Math.floor(prevTotal / 12);
  const prevMonth = (prevTotal % 12) + 1;
  const prevRange = dateKeysRangeUtc(
    monthGrid(prevYear, prevMonth).filter((c) => c.inMonth).map((c) => c.dateKey),
    timeZone,
  );
  const baseWhere = { workspaceId: workspace.id, clientId: client.id };

  const [posts, reviewPosts, futureScheduled, monthCounts, prevCounts, draftCount] =
    await Promise.all([
      prisma.post.findMany({
        where: {
          ...baseWhere,
          scheduledAt: { gte: start, lt: end },
          ...(statusFilter ? { status: statusFilter } : {}),
        },
        include: {
          destinations: { include: { socialAccount: { select: { platform: true } } } },
        },
        orderBy: { scheduledAt: "asc" },
      }),
      prisma.post.findMany({
        where: { ...baseWhere, status: { in: ["draft", "in_review"] } },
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
          ...baseWhere,
          status: { in: ["scheduled", "publishing"] },
          scheduledAt: { gte: new Date() },
        },
        select: {
          id: true,
          title: true,
          status: true,
          scheduledAt: true,
          postMedia: {
            take: 1,
            include: { media: { select: { url: true, type: true } } },
          },
        },
        orderBy: { scheduledAt: "asc" },
        take: 500,
      }),
      prisma.post.groupBy({
        by: ["status"],
        where: { ...baseWhere, scheduledAt: { gte: monthRange.start, lt: monthRange.end } },
        _count: { _all: true },
      }),
      prisma.post.groupBy({
        by: ["status"],
        where: { ...baseWhere, scheduledAt: { gte: prevRange.start, lt: prevRange.end } },
        _count: { _all: true },
      }),
      prisma.post.count({ where: { ...baseWhere, status: "draft" } }),
    ]);

  const countOf = (rows: typeof monthCounts, status: string) =>
    rows.find((r) => r.status === status)?._count._all ?? 0;
  const scheduledCount = countOf(monthCounts, "scheduled") + countOf(monthCounts, "publishing");
  const publishedCount = countOf(monthCounts, "published");
  const failedCount = countOf(monthCounts, "failed");
  const inReviewCount = reviewPosts.filter((p) => p.status === "in_review").length;
  /** Real % change vs last month; null when no previous data (never invented). */
  const pctVsPrev = (current: number, prev: number) =>
    prev > 0 ? Math.round(((current - prev) / prev) * 100) : null;
  const scheduledPct = pctVsPrev(
    scheduledCount,
    countOf(prevCounts, "scheduled") + countOf(prevCounts, "publishing"),
  );
  const publishedPct = pctVsPrev(publishedCount, countOf(prevCounts, "published"));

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
        ? monthLabel(anchor.year, anchor.month)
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

  const navPill =
    "rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50";
  const stats: {
    label: string;
    value: number;
    sub: string;
    pct: number | null;
    chip: string;
    icon: string;
  }[] = [
    { label: "Scheduled", value: scheduledCount, sub: `in ${monthLabel(anchor.year, anchor.month)}`, pct: scheduledPct, chip: "bg-violet-100 text-violet-600", icon: STATUS_FILTERS[1].icon },
    { label: "In review", value: inReviewCount, sub: "waiting for approval", pct: null, chip: "bg-amber-100 text-amber-600", icon: STATUS_FILTERS[2].icon },
    { label: "Drafts", value: draftCount, sub: "not scheduled yet", pct: null, chip: "bg-blue-100 text-blue-600", icon: STATUS_FILTERS[3].icon },
    { label: "Published", value: publishedCount, sub: `in ${monthLabel(anchor.year, anchor.month)}`, pct: publishedPct, chip: "bg-emerald-100 text-emerald-600", icon: STATUS_FILTERS[4].icon },
    { label: "Failed", value: failedCount, sub: `in ${monthLabel(anchor.year, anchor.month)}`, pct: null, chip: "bg-red-100 text-red-500", icon: STATUS_FILTERS[5].icon },
  ];
  const upcoming = futureScheduled.slice(0, 5);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start gap-4">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-[0_14px_28px_-12px_rgba(37,99,235,0.9)]" aria-hidden>
          <Ico d={STATUS_FILTERS[1].icon} className="h-7 w-7" />
        </span>
        <div className="min-w-0">
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
            Calendar – {client.name}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {heading} · {timeZone} · Queue {client.queueTimes.join(", ")}
          </p>
        </div>
      </div>

      {/* Filters + navigation */}
      <div className="flex flex-wrap items-center gap-2">
        {STATUS_FILTERS.map((filter) => (
          <Link
            key={filter.value || "all"}
            href={href({ status: filter.value })}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold shadow-sm transition ${
              statusFilter === filter.value
                ? "bg-blue-600 text-white shadow-[0_10px_20px_-10px_rgba(37,99,235,0.9)]"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {filter.icon ? <Ico d={filter.icon} className="h-4 w-4" /> : null}
            {filter.label}
          </Link>
        ))}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Link href={href({ date: shift(-1) })} className={navPill}>‹ Prev</Link>
          <Link href={href({ date: todayKey })} className={navPill}>Today</Link>
          <Link href={href({ date: shift(1) })} className={navPill}>Next ›</Link>
          {(["month", "week", "quarter"] as const).map((v) => (
            <Link
              key={v}
              href={href({ view: v })}
              className={`${navPill} ${view === v ? "border-blue-600 font-bold text-blue-700 ring-1 ring-blue-600" : ""}`}
            >
              {v === "quarter" ? "3 months" : v === "month" ? "Month" : "Week"}
            </Link>
          ))}
        </div>
      </div>

      {/* Stat cards (real counts) */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        {stats.map((s) => (
          <div key={s.label} className="rounded-2xl border border-slate-200/70 bg-white p-4 shadow-card">
            <div className="flex items-center gap-3">
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${s.chip}`} aria-hidden>
                <Ico d={s.icon} className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-2xl font-extrabold leading-none text-slate-900">{s.value}</p>
                <p className="mt-1 text-sm font-medium text-slate-600">{s.label}</p>
              </div>
            </div>
            <p className="mt-2 truncate text-xs text-slate-400" title={s.sub}>{s.sub}</p>
            {s.pct !== null ? (
              <p className={`text-xs font-semibold ${s.pct >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                {s.pct >= 0 ? "+" : ""}{s.pct}% vs last month
              </p>
            ) : null}
          </div>
        ))}
      </div>

      <FieldError message={params.error} />
      {params.batch && (
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">{params.batch}</p>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[1fr_340px]">
        {/* Calendar card */}
        <div>
          <Card className="overflow-x-auto">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <Link href={href({ date: shift(-1) })} aria-label="Previous period" className="rounded-lg px-2 py-1 text-lg font-bold text-slate-600 hover:bg-slate-100">‹</Link>
              <Link href={href({ date: shift(1) })} aria-label="Next period" className="rounded-lg px-2 py-1 text-lg font-bold text-slate-600 hover:bg-slate-100">›</Link>
              <h2 className="text-lg font-extrabold text-slate-900">{heading}</h2>
              <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-slate-600">
                {LEGEND.map((status) => (
                  <span key={status} className="inline-flex items-center gap-1.5">
                    <span className={`h-2 w-2 rounded-full ${CATEGORY[status].dot}`} aria-hidden />
                    {CATEGORY[status].label}
                  </span>
                ))}
              </div>
            </div>

            {view === "quarter" ? (
              <div className="grid gap-5 lg:grid-cols-3">
                {quarterMonths.map((m) => (
                  <div key={`${m.year}-${m.month}`}>
                    <h3 className="mb-2 text-sm font-bold text-slate-800">{m.label}</h3>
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
                                ? "border-blue-500 bg-blue-50 font-bold ring-1 ring-blue-200"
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
              <div className="min-w-[680px]">
                <div className="grid grid-cols-7">
                  {WEEKDAYS.map((day) => (
                    <div key={day} className="px-2 py-2 text-center text-xs font-bold text-slate-700">{day}</div>
                  ))}
                </div>
                <div className="grid grid-cols-7 overflow-hidden rounded-xl border border-slate-200">
                  {cells.map((cell, i) => {
                    const dayPosts = postsByDay.get(cell.dateKey) ?? [];
                    // Group the day's posts into one chip per status (reference design).
                    const groups = new Map<string, typeof dayPosts>();
                    for (const post of dayPosts) {
                      const list = groups.get(post.status) ?? [];
                      list.push(post);
                      groups.set(post.status, list);
                    }
                    const isToday = cell.dateKey === todayKey;
                    return (
                      <div
                        key={cell.dateKey}
                        className={`min-h-[104px] border-slate-200 p-1.5 ${i % 7 !== 6 ? "border-r" : ""} ${i < cells.length - 7 ? "border-b" : ""} ${
                          isToday ? "bg-blue-50/70 shadow-[inset_0_0_0_2px_#3b82f6]" : "bg-white"
                        } ${cell.inMonth ? "" : "bg-slate-50/60"}`}
                      >
                        <p className={`px-1 text-sm ${cell.inMonth ? "font-semibold text-slate-800" : "text-slate-400"}`}>
                          {cell.day}
                        </p>
                        <div className="mt-1 space-y-1">
                          {[...groups.entries()].map(([status, group]) => {
                            const cat = CATEGORY[status] ?? CATEGORY.draft;
                            const times = group
                              .map((p) => (p.scheduledAt ? formatTimeInTimeZone(p.scheduledAt, timeZone) : ""))
                              .filter(Boolean)
                              .join(", ");
                            return (
                              <Link
                                key={status}
                                href={`/dashboard/composer?postId=${group[0].id}`}
                                title={group.map((p) => `${p.title} (${cat.label})`).join("\n")}
                                className={`block rounded-lg px-2 py-1.5 ring-1 transition hover:brightness-95 ${cat.chip}`}
                              >
                                <span className="flex items-center gap-1 text-xs font-bold">
                                  {status === "failed" ? (
                                    <Ico d={STATUS_FILTERS[5].icon} className="h-3.5 w-3.5" />
                                  ) : status === "in_review" ? (
                                    <Ico d={STATUS_FILTERS[2].icon} className="h-3.5 w-3.5" />
                                  ) : status === "draft" ? (
                                    <Ico d={STATUS_FILTERS[3].icon} className="h-3.5 w-3.5" />
                                  ) : (
                                    <Ico d="M4 5h16v14H4zM4 9h16M8 5v14" className="h-3.5 w-3.5" />
                                  )}
                                  {group.length} post{group.length === 1 ? "" : "s"}
                                </span>
                                <span className="block truncate text-[11px] opacity-80">
                                  {status === "in_review" || status === "draft" || status === "failed"
                                    ? cat.label
                                    : times}
                                </span>
                              </Link>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </Card>

          {/* Schedule buffer (Phase 1, real counts) */}
          <p className="mt-3 px-1 text-xs text-slate-500">
            <span className="font-bold text-slate-700">Schedule buffer:</span>{" "}
            next 3 days {withinDays(3)} · 7 days {withinDays(7)} · 30 days {withinDays(30)} · 90
            days {withinDays(90)} · runway {runwayDays} days ·{" "}
            <span className={gapDaysNext14.length > 0 ? "font-semibold text-amber-700" : "font-semibold text-emerald-700"}>
              {gapDaysNext14.length === 0
                ? "every day covered for 14 days ✓"
                : `${gapDaysNext14.length} empty day(s) in next 14`}
            </span>
          </p>
        </div>

        {/* Right rail */}
        <Card className="space-y-6">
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

          <section className="border-t border-slate-100 pt-5">
            <div className="flex items-center gap-2">
              <span className="text-blue-600"><Ico d={STATUS_FILTERS[1].icon} className="h-5 w-5" /></span>
              <h2 className="text-base font-extrabold text-slate-900">Upcoming posts</h2>
              <Link href={href({ status: "scheduled" })} className="ml-auto text-sm font-semibold text-blue-600 hover:underline">
                View all →
              </Link>
            </div>
            {upcoming.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">
                No upcoming scheduled posts for {client.name} yet.
              </p>
            ) : (
              <ul className="mt-3 space-y-3">
                {upcoming.map((post) => {
                  const thumb = post.postMedia[0]?.media;
                  return (
                    <li key={post.id} className="flex items-center gap-3">
                      {thumb && thumb.type === "image" ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={thumb.url} alt="" className="h-11 w-14 shrink-0 rounded-lg object-cover" />
                      ) : (
                        <span className="flex h-11 w-14 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-500" aria-hidden>
                          <Ico d="M4 5h16v14H4zM4 9h16M8 5v14" className="h-5 w-5" />
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/dashboard/composer?postId=${post.id}`}
                          className="block truncate text-sm font-semibold text-slate-800 hover:underline"
                          title={post.title}
                        >
                          {post.title}
                        </Link>
                        <p className="text-xs text-slate-500">
                          {post.scheduledAt
                            ? formatDateTimeInTimeZone(post.scheduledAt, timeZone)
                            : ""}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 ring-1 ring-emerald-100">
                        Scheduled
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="border-t border-slate-100 pt-5">
            <div className="flex items-center gap-2">
              <span className="text-blue-600"><Ico d="M13 2L4.5 13.5H11L9.5 22 19 10h-6.5L13 2z" className="h-5 w-5" /></span>
              <h2 className="text-base font-extrabold text-slate-900">Quick actions</h2>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Link
                href="/dashboard/composer"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-bold text-white shadow-[0_12px_24px_-12px_rgba(37,99,235,0.9)] transition hover:bg-blue-500"
              >
                <Ico d="M17 3a2.8 2.8 0 1 1 4 4L8 20l-5 1 1-5L17 3z" className="h-4 w-4" />
                Create post
              </Link>
              <Link
                href="/dashboard/composer"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-50 px-3 py-2.5 text-sm font-bold text-slate-700 ring-1 ring-blue-100 transition hover:bg-blue-100"
              >
                <Ico d="M12 3l9 5-9 5-9-5 9-5zm-9 9l9 5 9-5M3 16l9 5 9-5" className="h-4 w-4" />
                Open composer
              </Link>
            </div>
          </section>
        </Card>
      </div>
    </div>
  );
}
