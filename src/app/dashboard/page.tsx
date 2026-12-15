import Link from "next/link";
import { prisma } from "@/lib/db";
import { getActiveContext } from "@/lib/tenant";
import {
  addDaysToDateKey,
  dateKeyInTimeZone,
  dateKeysRangeUtc,
  formatDateTimeInTimeZone,
  weekDateKeys,
} from "@/lib/time";
import { Badge, Card, PageHeader, PlatformBadge, StatCard } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

/** Dashboard home (M5+M6): real counts + next scheduled posts for the active client. */
export default async function DashboardPage() {
  const { user, workspace, client, membership } = await getActiveContext();

  if (!workspace) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-extrabold tracking-tight">Dashboard</h1>
        <Card>
          <p className="text-sm text-slate-600">
            You are not a member of any workspace yet. Ask a workspace owner to invite you,
            or register a new account to create one.
          </p>
        </Card>
      </div>
    );
  }

  const timeZone = client?.timezone ?? workspace.timezone;
  const now = new Date();
  const week = dateKeysRangeUtc(
    weekDateKeys(dateKeyInTimeZone(now, timeZone)),
    timeZone,
  );

  const clientWhere = client
    ? { workspaceId: workspace.id, clientId: client.id }
    : null;

  const [
    connectedAccounts,
    scheduledThisWeek,
    inReview,
    publishedTotal,
    failed,
    nextScheduled,
    openComments,
    openLeads,
    publishedLast7,
  ] = clientWhere
    ? await Promise.all([
        prisma.socialAccount.count({
          where: { ...clientWhere, status: "connected" },
        }),
        prisma.post.count({
          where: {
            ...clientWhere,
            status: { in: ["scheduled", "publishing"] },
            scheduledAt: { gte: week.start, lt: week.end },
          },
        }),
        prisma.post.count({ where: { ...clientWhere, status: "in_review" } }),
        prisma.post.count({ where: { ...clientWhere, status: "published" } }),
        prisma.post.count({ where: { ...clientWhere, status: "failed" } }),
        prisma.post.findMany({
          where: {
            ...clientWhere,
            status: { in: ["scheduled", "publishing"] },
            scheduledAt: { gte: now },
          },
          include: {
            destinations: {
              include: { socialAccount: { select: { platform: true, name: true } } },
            },
          },
          orderBy: { scheduledAt: "asc" },
          take: 5,
        }),
        prisma.comment.count({
          where: { ...clientWhere, status: "open" },
        }),
        prisma.comment.count({
          where: { ...clientWhere, status: "open", isLead: true },
        }),
        prisma.postDestination.findMany({
          where: {
            status: "published",
            publishedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) },
            post: { workspaceId: workspace.id, clientId: client.id },
          },
          select: { publishedAt: true },
        }),
      ])
    : [0, 0, 0, 0, 0, [], 0, 0, []];

  // Real last-7-days publishing bars (Phase 1 dashboard honesty):
  // counts of actually published destinations per client-timezone day.
  const todayKey = dateKeyInTimeZone(now, timeZone);
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const key = addDaysToDateKey(todayKey, i - 6);
    return {
      key,
      count: publishedLast7.filter(
        (d) => d.publishedAt && dateKeyInTimeZone(d.publishedAt, timeZone) === key,
      ).length,
    };
  });
  const last7Max = Math.max(1, ...last7.map((d) => d.count));
  const todayLabel = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone,
  }).format(now);

  const stats = [
    { label: "Scheduled this week", value: scheduledThisWeek, href: "/dashboard/calendar", icon: "🗓", accent: "bg-blue-50 text-blue-600" },
    { label: "In review", value: inReview, href: "/dashboard/calendar", icon: "◐", accent: "bg-amber-50 text-amber-600" },
    { label: "Published total", value: publishedTotal, href: "/dashboard/calendar?status=published", icon: "▶", accent: "bg-emerald-50 text-emerald-600" },
    { label: "Failed", value: failed, href: "/dashboard/calendar?status=failed", icon: "!", accent: "bg-red-50 text-red-600" },
    { label: "Open comments", value: openComments, href: "/dashboard/inbox?status=open", icon: "💬", accent: "bg-purple-50 text-purple-600" },
    { label: "Open leads", value: openLeads, href: "/dashboard/inbox?status=open&lead=1", icon: "★", accent: "bg-pink-50 text-pink-600" },
    { label: "Connected accounts", value: connectedAccounts, href: "/dashboard/accounts", icon: "🔗", accent: "bg-sky-50 text-sky-600" },
    { label: "Clients / brands", value: workspace.clients.length, href: "/dashboard/clients", icon: "👥", accent: "bg-indigo-50 text-indigo-600" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <PageHeader
          title={
            <>
              {workspace.name}
              {client ? <span className="font-semibold text-slate-400"> · {client.name}</span> : null}
            </>
          }
          subtitle={
            <>
              Welcome back{user.name ? `, ${user.name}` : ""} · signed in as{" "}
              <span className="font-semibold text-slate-700">{membership?.role}</span> · {todayLabel} · {timeZone}
              {client ? ` · queue ${client.queueTimes.join(", ")}` : ""}
            </>
          }
          actions={
            <Link
              href="/dashboard/composer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
            >
              + New post
            </Link>
          }
        />
        {client?.tagline && (
          <p className="mt-2 text-base font-medium text-brand-700" lang="bn">
            {client.tagline}
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => (
          <Link key={stat.label} href={stat.href} className="block rounded-2xl focus:outline-none focus:ring-2 focus:ring-brand-200">
            <StatCard
              label={stat.label}
              value={stat.value}
              accent={stat.accent}
              icon={<span className="text-sm font-bold">{stat.icon}</span>}
              sub={<span className="font-semibold text-brand-600">View →</span>}
              className="h-full"
            />
          </Link>
        ))}
      </div>

      <Card>
        <h2 className="text-base font-bold tracking-tight">
          Published last 7 days (real)
        </h2>
        <div className="mt-4 flex h-28 items-end gap-2">
          {last7.map((day) => (
            <div key={day.key} className="flex flex-1 flex-col items-center gap-1">
              <span className="text-xs font-bold text-slate-700">{day.count}</span>
              <div
                className="w-full rounded-t-lg bg-brand-500"
                style={{ height: `${Math.max(4, (day.count / last7Max) * 72)}px` }}
                title={`${day.key}: ${day.count} published`}
              />
              <span className="text-[10px] text-slate-500">{day.key.slice(5)}</span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Actual published destinations per day in {timeZone}. No sample data.
        </p>
      </Card>

      <Card>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold tracking-tight">Next scheduled posts</h2>
          <Link
            href="/dashboard/calendar"
            className="text-sm font-semibold text-brand-700 hover:underline"
          >
            Open calendar →
          </Link>
        </div>
        {nextScheduled.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">
            Nothing scheduled yet. Create a post in the{" "}
            <Link href="/dashboard/composer" className="font-semibold text-brand-700 hover:underline">
              composer
            </Link>{" "}
            or approve drafts from the calendar batch review.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {nextScheduled.map((post) => (
              <li key={post.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <Link
                    href={`/dashboard/composer?postId=${post.id}`}
                    className="block truncate font-semibold hover:underline"
                  >
                    {post.title}
                  </Link>
                  <p className="mt-1 flex flex-wrap items-center gap-1.5">
                    {post.destinations.length === 0 ? (
                      <span className="text-xs text-slate-500">No destinations</span>
                    ) : (
                      post.destinations.map((d, i) => (
                        <span key={i} className="inline-flex items-center gap-1.5">
                          <PlatformBadge platform={d.socialAccount.platform} />
                          <span className="text-xs text-slate-500">{d.socialAccount.name}</span>
                        </span>
                      ))
                    )}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-100">
                  {post.scheduledAt
                    ? formatDateTimeInTimeZone(post.scheduledAt, timeZone)
                    : "—"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <h2 className="text-base font-bold tracking-tight">Your clients</h2>
        {workspace.clients.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">
            No clients yet.{" "}
            <Link href="/dashboard/clients" className="font-semibold text-brand-700 hover:underline">
              Add your first client
            </Link>
            .
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {workspace.clients.map((c) => (
              <li key={c.id} className="flex items-center justify-between py-3">
                <div>
                  <p className="font-semibold">{c.name}</p>
                  {c.tagline && (
                    <p className="text-sm text-slate-500" lang="bn">
                      {c.tagline}
                    </p>
                  )}
                </div>
                <Badge tone={c.id === client?.id ? "green" : "slate"}>
                  {c.id === client?.id ? "● Active" : c.status}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
