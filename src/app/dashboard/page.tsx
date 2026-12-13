import Link from "next/link";
import { prisma } from "@/lib/db";
import { getActiveContext } from "@/lib/tenant";
import {
  dateKeyInTimeZone,
  dateKeysRangeUtc,
  formatDateTimeInTimeZone,
  weekDateKeys,
} from "@/lib/time";
import { Card } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

/** Dashboard home (M5+M6): real counts + next scheduled posts for the active client. */
export default async function DashboardPage() {
  const { user, workspace, client, membership } = await getActiveContext();

  if (!workspace) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Dashboard</h1>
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
      ])
    : [0, 0, 0, 0, 0, [], 0, 0];

  const stats = [
    { label: "Scheduled this week", value: scheduledThisWeek, href: "/dashboard/calendar" },
    { label: "In review", value: inReview, href: "/dashboard/calendar" },
    { label: "Published total", value: publishedTotal, href: "/dashboard/calendar?status=published" },
    { label: "Failed", value: failed, href: "/dashboard/calendar?status=failed" },
    { label: "Open comments", value: openComments, href: "/dashboard/inbox?status=open" },
    { label: "Open leads", value: openLeads, href: "/dashboard/inbox?status=open&lead=1" },
    { label: "Connected accounts", value: connectedAccounts, href: "/dashboard/accounts" },
    { label: "Clients / brands", value: workspace.clients.length, href: "/dashboard/clients" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">
          {workspace.name}
          {client ? <span className="text-slate-400"> · {client.name}</span> : null}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Welcome back{user.name ? `, ${user.name}` : ""}. You are signed in as{" "}
          <span className="font-semibold">{membership?.role}</span> · timezone {timeZone}
          {client ? ` · queue ${client.queueTimes.join(", ")}` : ""}.
        </p>
        {client?.tagline && (
          <p className="mt-2 text-base font-medium text-brand-800" lang="bn">
            {client.tagline}
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {stats.map((stat) => (
          <Card key={stat.label}>
            <p className="text-sm text-slate-500">{stat.label}</p>
            <p className="mt-1 text-3xl font-extrabold">{stat.value}</p>
            <Link
              href={stat.href}
              className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline"
            >
              View →
            </Link>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Next scheduled posts</h2>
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
                  <p className="text-xs text-slate-500">
                    {post.destinations
                      .map(
                        (d) =>
                          `${d.socialAccount.platform === "facebook" ? "FB" : "IG"} ${d.socialAccount.name}`,
                      )
                      .join(", ") || "No destinations"}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-800">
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
        <h2 className="text-lg font-bold">Your clients</h2>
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
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    c.id === client?.id ? "bg-brand-100 text-brand-800" : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {c.id === client?.id ? "Active" : c.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
