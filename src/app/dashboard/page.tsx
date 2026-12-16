import Link from "next/link";
import type { ReactNode } from "react";
import { prisma } from "@/lib/db";
import { getActiveContext } from "@/lib/tenant";
import {
  addDaysToDateKey,
  dateKeyInTimeZone,
  dateKeysRangeUtc,
  formatDateTimeInTimeZone,
  weekDateKeys,
} from "@/lib/time";
import { Badge, PlatformBadge } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

/* ------------------------------------------------------------------ */
/* Mini charts — REAL last-7-days series only. Zero data renders a     */
/* flat baseline / minimum-height bars, never invented waves.         */
/* ------------------------------------------------------------------ */

function Sparkline({ values, stroke, fill }: { values: number[]; stroke: string; fill: string }) {
  const w = 120;
  const h = 44;
  const max = Math.max(1, ...values);
  const points = values.map((v, i) => {
    const x = (i / Math.max(1, values.length - 1)) * w;
    const y = h - 3 - (v / max) * (h - 10);
    return [x, y] as const;
  });
  const line = points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${w},${h} L0,${h} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-11 w-[120px]" aria-hidden preserveAspectRatio="none">
      <path d={area} fill={fill} />
      <path d={line} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function MiniBars({ values, color }: { values: number[]; color: string }) {
  const max = Math.max(1, ...values);
  return (
    <div className="flex h-11 w-[120px] items-end gap-[5px]" aria-hidden>
      {values.map((v, i) => (
        <div
          key={i}
          className="flex-1 rounded-t-[3px]"
          style={{
            height: `${Math.max(14, (v / max) * 100)}%`,
            backgroundColor: color,
            opacity: v === 0 ? 0.35 : 0.55 + (v / max) * 0.45,
          }}
        />
      ))}
    </div>
  );
}

function StatTile({
  label,
  value,
  href,
  icon,
  chip,
  chart,
  chartTitle,
}: {
  label: string;
  value: number;
  href: string;
  icon: ReactNode;
  chip: string;
  chart: ReactNode;
  chartTitle: string;
}) {
  return (
    <Link
      href={href}
      title={chartTitle}
      className="group relative block overflow-hidden rounded-[18px] border border-white/80 bg-white p-5 shadow-[0_18px_40px_-24px_rgba(30,64,175,0.35)] transition hover:-translate-y-0.5 hover:shadow-[0_24px_44px_-24px_rgba(30,64,175,0.45)] focus:outline-none focus:ring-2 focus:ring-blue-200"
    >
      <div className="flex items-start gap-3.5">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${chip}`} aria-hidden>
          {icon}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium text-slate-600">{label}</span>
          <span className="mt-0.5 block text-[26px] font-extrabold leading-none tracking-tight text-slate-900">
            {value}
          </span>
          <span className="mt-1.5 inline-block text-[13px] font-semibold text-blue-600 group-hover:underline">
            View →
          </span>
        </span>
      </div>
      <div className="pointer-events-none absolute bottom-3 right-4">{chart}</div>
    </Link>
  );
}

const iconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  className: "h-5 w-5",
  "aria-hidden": true,
} as const;

const AVATAR_COLORS = [
  "bg-violet-600",
  "bg-slate-900",
  "bg-slate-800",
  "bg-slate-900",
  "bg-purple-600",
  "bg-blue-600",
  "bg-emerald-600",
  "bg-pink-600",
];

/** Dashboard home: reference design, real counts + real 7-day series. */
export default async function DashboardPage() {
  const { user, workspace, client, membership } = await getActiveContext();

  if (!workspace) {
    return (
      <div className="rounded-[18px] border border-white/80 bg-white p-6 shadow-[0_18px_40px_-24px_rgba(30,64,175,0.35)]">
        <h1 className="text-2xl font-extrabold tracking-tight">Dashboard</h1>
        <p className="mt-2 text-sm text-slate-600">
          You are not a member of any workspace yet. Ask a workspace owner to invite you,
          or register a new account to create one.
        </p>
      </div>
    );
  }

  const timeZone = client?.timezone ?? workspace.timezone;
  const now = new Date();
  const week = dateKeysRangeUtc(weekDateKeys(dateKeyInTimeZone(now, timeZone)), timeZone);
  const since7 = new Date(now.getTime() - 7 * 86_400_000);
  const clientWhere = client ? { workspaceId: workspace.id, clientId: client.id } : null;

  const empty = {
    connectedAccounts: 0,
    scheduledThisWeek: 0,
    inReview: 0,
    publishedTotal: 0,
    failed: 0,
    openComments: 0,
    openLeads: 0,
  };

  const [counts, nextScheduled, series] = clientWhere
    ? await Promise.all([
        Promise.all([
          prisma.socialAccount.count({ where: { ...clientWhere, status: "connected" } }),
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
          prisma.comment.count({ where: { ...clientWhere, status: "open" } }),
          prisma.comment.count({ where: { ...clientWhere, status: "open", isLead: true } }),
        ]).then(
          ([connectedAccounts, scheduledThisWeek, inReview, publishedTotal, failed, openComments, openLeads]) => ({
            connectedAccounts,
            scheduledThisWeek,
            inReview,
            publishedTotal,
            failed,
            openComments,
            openLeads,
          }),
        ),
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
        // Real 7-day event dates per metric (bucketed below by client timezone).
        Promise.all([
          prisma.post.findMany({
            where: { ...clientWhere, status: { in: ["scheduled", "publishing"] }, scheduledAt: { gte: since7 } },
            select: { scheduledAt: true },
          }),
          prisma.post.findMany({
            where: { ...clientWhere, status: "in_review", createdAt: { gte: since7 } },
            select: { createdAt: true },
          }),
          prisma.postDestination.findMany({
            where: {
              status: "published",
              publishedAt: { gte: since7 },
              post: { workspaceId: workspace.id, clientId: client!.id },
            },
            select: { publishedAt: true },
          }),
          prisma.post.findMany({
            where: { ...clientWhere, status: "failed", updatedAt: { gte: since7 } },
            select: { updatedAt: true },
          }),
          prisma.comment.findMany({
            where: { ...clientWhere, status: "open", createdAt: { gte: since7 } },
            select: { createdAt: true },
          }),
          prisma.comment.findMany({
            where: { ...clientWhere, status: "open", isLead: true, createdAt: { gte: since7 } },
            select: { createdAt: true },
          }),
          prisma.socialAccount.findMany({
            where: { ...clientWhere, status: "connected", createdAt: { gte: since7 } },
            select: { createdAt: true },
          }),
        ]),
      ])
    : [empty, [], [[], [], [], [], [], [], []]] as const;

  const todayKey = dateKeyInTimeZone(now, timeZone);
  const bucket = (dates: Array<Date | null>) =>
    Array.from({ length: 7 }, (_, i) => {
      const key = addDaysToDateKey(todayKey, i - 6);
      return dates.filter((d) => d && dateKeyInTimeZone(d, timeZone) === key).length;
    });

  const [scheduledSeries, reviewSeries, publishedSeries, failedSeries, commentsSeries, leadsSeries, accountsSeries] = [
    bucket(series[0].map((r) => ("scheduledAt" in r ? r.scheduledAt : null))),
    bucket(series[1].map((r) => ("createdAt" in r ? r.createdAt : null))),
    bucket(series[2].map((r) => ("publishedAt" in r ? r.publishedAt : null))),
    bucket(series[3].map((r) => ("updatedAt" in r ? r.updatedAt : null))),
    bucket(series[4].map((r) => ("createdAt" in r ? r.createdAt : null))),
    bucket(series[5].map((r) => ("createdAt" in r ? r.createdAt : null))),
    bucket(series[6].map((r) => ("createdAt" in r ? r.createdAt : null))),
  ];
  // Clients/brands bars: real client creation dates in this workspace.
  const clientsSeries = bucket(workspace.clients.map((c) => c.createdAt));

  const dateTimeLabel = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  }).format(now);

  const stats = [
    {
      label: "Scheduled this week",
      value: counts.scheduledThisWeek,
      href: "/dashboard/calendar",
      chip: "bg-blue-100 text-blue-700",
      icon: (
        <svg {...iconProps}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
      ),
      chart: <Sparkline values={scheduledSeries} stroke="#3b82f6" fill="rgba(59,130,246,0.14)" />,
      chartTitle: "Scheduled posts per day, last 7 days (real data)",
    },
    {
      label: "In review",
      value: counts.inReview,
      href: "/dashboard/calendar",
      chip: "bg-emerald-100 text-emerald-600",
      icon: (
        <svg {...iconProps}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></svg>
      ),
      chart: <Sparkline values={reviewSeries} stroke="#10b981" fill="rgba(16,185,129,0.14)" />,
      chartTitle: "Posts entering review per day, last 7 days (real data)",
    },
    {
      label: "Published total",
      value: counts.publishedTotal,
      href: "/dashboard/calendar?status=published",
      chip: "bg-purple-100 text-purple-600",
      icon: (
        <svg {...iconProps}><path d="M12 19V5M5 12l7-7 7 7" /></svg>
      ),
      chart: <MiniBars values={publishedSeries} color="#c4b5fd" />,
      chartTitle: "Published destinations per day, last 7 days (real data)",
    },
    {
      label: "Failed",
      value: counts.failed,
      href: "/dashboard/calendar?status=failed",
      chip: "bg-green-100 text-green-600",
      icon: (
        <svg {...iconProps}><circle cx="12" cy="12" r="9" /><path d="m8.5 12.5 2.5 2.5 5-5.5" /></svg>
      ),
      chart: <MiniBars values={failedSeries} color="#fda4af" />,
      chartTitle: "Failed posts per day, last 7 days (real data)",
    },
    {
      label: "Open comments",
      value: counts.openComments,
      href: "/dashboard/inbox?status=open",
      chip: "bg-orange-100 text-orange-500",
      icon: (
        <svg {...iconProps}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" /></svg>
      ),
      chart: <Sparkline values={commentsSeries} stroke="#f59e0b" fill="rgba(245,158,11,0.14)" />,
      chartTitle: "Open comments received per day, last 7 days (real data)",
    },
    {
      label: "Open leads",
      value: counts.openLeads,
      href: "/dashboard/inbox?status=open&lead=1",
      chip: "bg-pink-100 text-pink-500",
      icon: (
        <svg {...iconProps}><path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3.4 1-4.5 2.5C10.9 4 9.3 3 7.5 3A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z" /></svg>
      ),
      chart: <Sparkline values={leadsSeries} stroke="#ec4899" fill="rgba(236,72,153,0.14)" />,
      chartTitle: "Open leads received per day, last 7 days (real data)",
    },
    {
      label: "Connected accounts",
      value: counts.connectedAccounts,
      href: "/dashboard/accounts",
      chip: "bg-teal-100 text-teal-600",
      icon: (
        <svg {...iconProps}><path d="M10 14a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 10a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></svg>
      ),
      chart: <Sparkline values={accountsSeries} stroke="#14b8a6" fill="rgba(20,184,166,0.14)" />,
      chartTitle: "Accounts connected per day, last 7 days (real data)",
    },
    {
      label: "Clients / brands",
      value: workspace.clients.length,
      href: "/dashboard/clients",
      chip: "bg-blue-100 text-blue-700",
      icon: (
        <svg {...iconProps}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>
      ),
      chart: <MiniBars values={clientsSeries} color="#93c5fd" />,
      chartTitle: "Clients added per day, last 7 days (real data)",
    },
  ];

  return (
    <div className="space-y-5">
      {/* Wave header */}
      <header className="flex items-start gap-4 pt-1">
        <span className="flex h-[62px] w-[62px] shrink-0 items-center justify-center rounded-[18px] bg-gradient-to-br from-blue-500 via-blue-600 to-indigo-600 text-[30px] font-extrabold text-white shadow-[0_18px_36px_-14px_rgba(37,99,235,0.8)]">
          S
        </span>
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-[28px] font-extrabold leading-tight tracking-tight text-slate-900">
            {workspace.name}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" className="h-5 w-5 text-slate-500" aria-hidden>
              <path d="m6 9 6 6 6-6" />
            </svg>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Welcome back{user.name ? `, ${user.name}` : ""} · Signed in as{" "}
            <span className="font-semibold text-slate-800">{membership?.role}</span> · {timeZone} · {dateTimeLabel}
            {client ? ` · queue ${client.queueTimes.join(", ")}` : ""}
          </p>
          <p className="mt-1 text-sm font-semibold text-blue-600">
            Create. Schedule. Grow — all in one place.
            {client?.tagline ? (
              <span className="ml-2 font-medium text-slate-500" lang="bn">
                {client.tagline}
              </span>
            ) : null}
          </p>
        </div>
      </header>

      {/* Stat cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => (
          <StatTile key={stat.label} {...stat} />
        ))}
      </div>

      {/* Next scheduled posts */}
      <section className="relative overflow-hidden rounded-[18px] border border-blue-100/80 bg-gradient-to-r from-[#dbeafe] via-[#e0eaff] to-[#e8edfd] px-5 py-5 shadow-[0_18px_40px_-26px_rgba(30,64,175,0.5)] sm:px-7">
        <div className="flex flex-wrap items-center gap-5">
          {/* Calendar illustration (inline SVG, no stock image) */}
          <svg viewBox="0 0 96 84" className="hidden h-[76px] w-[88px] shrink-0 drop-shadow-[0_14px_18px_rgba(37,99,235,0.35)] sm:block" aria-hidden>
            <rect x="8" y="14" width="62" height="58" rx="10" fill="#ffffff" />
            <path d="M8 24a10 10 0 0 1 10-10h42a10 10 0 0 1 10 10v8H8Z" fill="#2563eb" />
            <rect x="20" y="6" width="7" height="16" rx="3.5" fill="#1d4ed8" />
            <rect x="51" y="6" width="7" height="16" rx="3.5" fill="#1d4ed8" />
            {[0, 1, 2].map((row) =>
              [0, 1, 2, 3].map((col) => (
                <rect
                  key={`${row}-${col}`}
                  x={16 + col * 13}
                  y={40 + row * 11}
                  width="8"
                  height="7"
                  rx="2"
                  fill={row === 1 && col === 2 ? "#2563eb" : "#bfdbfe"}
                />
              )),
            )}
            <circle cx="72" cy="62" r="17" fill="#1d4ed8" />
            <circle cx="72" cy="62" r="13.5" fill="#eff6ff" />
            <path d="M72 54v8l6 4" fill="none" stroke="#1d4ed8" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>

          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-[17px] font-extrabold tracking-tight text-blue-800">
              <svg {...iconProps} className="h-5 w-5"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
              Next scheduled posts
            </h2>
            {nextScheduled.length === 0 ? (
              <p className="mt-1.5 text-sm text-slate-700">
                Nothing scheduled yet. Create a post in the{" "}
                <Link href="/dashboard/composer" className="font-semibold text-blue-700 hover:underline">
                  composer
                </Link>{" "}
                or approve drafts from the calendar batch review.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {nextScheduled.map((post) => (
                  <li key={post.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/70 px-3.5 py-2.5">
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <Link href={`/dashboard/composer?postId=${post.id}`} className="truncate font-semibold text-slate-900 hover:underline">
                        {post.title}
                      </Link>
                      {post.destinations.map((d, i) => (
                        <span key={i} className="inline-flex items-center gap-1.5">
                          <PlatformBadge platform={d.socialAccount.platform} />
                          <span className="text-xs text-slate-500">{d.socialAccount.name}</span>
                        </span>
                      ))}
                    </span>
                    <span className="shrink-0 rounded-full bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white">
                      {post.scheduledAt ? formatDateTimeInTimeZone(post.scheduledAt, timeZone) : "—"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <Link
            href="/dashboard/calendar"
            className="shrink-0 rounded-full bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-sm transition hover:bg-blue-50"
          >
            Open calendar →
          </Link>
        </div>
      </section>

      {/* Clients + promo */}
      <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="rounded-[18px] border border-white/80 bg-white p-6 shadow-[0_18px_40px_-24px_rgba(30,64,175,0.35)]">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2.5 text-[17px] font-extrabold tracking-tight text-slate-900">
              <svg {...iconProps} className="h-5 w-5 text-slate-700">
                <circle cx="9" cy="8" r="3.5" />
                <path d="M2.5 20c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5" />
                <path d="M16 5.2a3.5 3.5 0 0 1 0 5.9M17.8 15.3c2 .7 3.3 2.3 3.8 4.7" />
              </svg>
              Your clients
            </h2>
            <span className="rounded-full bg-violet-100 px-3 py-1 text-xs font-bold text-violet-700">
              {workspace.clients.length} total
            </span>
          </div>

          {workspace.clients.length === 0 ? (
            <p className="mt-3 text-sm text-slate-600">
              No clients yet.{" "}
              <Link href="/dashboard/clients" className="font-semibold text-blue-700 hover:underline">
                Add your first client
              </Link>
              .
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100">
              {workspace.clients.map((c, i) => (
                <li key={c.id} className="flex items-center gap-3.5 py-3.5">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${AVATAR_COLORS[i % AVATAR_COLORS.length]}`}
                    aria-hidden
                  >
                    {c.name.trim().charAt(0).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-slate-900">{c.name}</span>
                    {c.tagline && (
                      <span className="block truncate text-[13px] text-slate-500" lang="bn">
                        {c.tagline}
                      </span>
                    )}
                  </span>
                  <Badge tone={c.id === client?.id ? "green" : "slate"}>
                    {c.id === client?.id ? "● Active" : c.status}
                  </Badge>
                  <Link
                    href="/dashboard/clients"
                    aria-label={`Manage ${c.name}`}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-lg font-bold leading-none text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                  >
                    ···
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Promo card — rocket + social icons are inline SVG */}
        <section className="relative overflow-hidden rounded-[18px] bg-gradient-to-br from-[#1e40af] via-[#2563eb] to-[#1d4ed8] p-6 text-white shadow-[0_24px_48px_-24px_rgba(37,99,235,0.8)]">
          <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 400 320" preserveAspectRatio="none">
            <path d="M-20 260 C 90 200, 180 300, 300 230 S 400 160, 430 200 L430 340 L-20 340 Z" fill="rgba(147,197,253,0.25)" />
            <path d="M-20 300 C 110 240, 220 330, 340 270 S 420 220, 430 250 L430 340 L-20 340 Z" fill="rgba(191,219,254,0.22)" />
            <circle cx="330" cy="46" r="2.5" fill="rgba(255,255,255,0.8)" />
            <circle cx="286" cy="84" r="1.8" fill="rgba(255,255,255,0.7)" />
            <circle cx="366" cy="110" r="2" fill="rgba(255,255,255,0.6)" />
            <circle cx="238" cy="40" r="1.6" fill="rgba(255,255,255,0.6)" />
          </svg>

          {/* Rocket */}
          <svg viewBox="0 0 120 150" aria-hidden className="absolute -right-1 top-5 h-[150px] w-[120px] rotate-[18deg] drop-shadow-[0_18px_24px_rgba(15,23,42,0.35)]">
            <path d="M60 4c17 15 26 38 26 64l-12 30H46L34 68c0-26 9-49 26-64Z" fill="#f8fafc" />
            <path d="M60 4c17 15 26 38 26 64l-4 10H38l-4-10c0-26 9-49 26-64Z" fill="#e2e8f0" opacity="0.55" />
            <circle cx="60" cy="52" r="13" fill="#2563eb" />
            <circle cx="60" cy="52" r="9" fill="#93c5fd" />
            <path d="M38 78 18 112l20-4 8-18Z" fill="#2563eb" />
            <path d="M82 78l20 34-20-4-8-18Z" fill="#1d4ed8" />
            <path d="M46 98h28l-5 14H51Z" fill="#f59e0b" />
            <path d="M52 112c2 14 5 24 8 34 3-10 6-20 8-34Z" fill="#f97316" />
            <path d="M56 112c1 9 2.5 16 4 22 1.5-6 3-13 4-22Z" fill="#fde68a" />
          </svg>

          <div className="relative max-w-[250px]">
            <span className="inline-block rounded-full bg-white/20 px-3.5 py-1.5 text-xs font-semibold backdrop-blur">
              Grow Faster
            </span>
            <h2 className="mt-4 text-[26px] font-extrabold leading-[1.15] tracking-tight">
              Automate
              <br />
              your social media
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-blue-100">
              Schedule posts, manage ads and track performance — all from one powerful platform.
            </p>
            <Link
              href="/dashboard/agent"
              className="mt-5 inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-blue-700 shadow-sm transition hover:bg-blue-50"
            >
              Explore Features →
            </Link>
          </div>

          {/* Social icons */}
          <div className="relative mt-8 flex items-center justify-end gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1877f2] text-[17px] font-extrabold ring-2 ring-white/30" aria-label="Facebook">f</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#962fbf] ring-2 ring-white/30" aria-label="Instagram">
              <svg viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" className="h-[18px] w-[18px]" aria-hidden>
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.2" cy="6.8" r="1" fill="white" stroke="none" />
              </svg>
            </span>
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#ff0000] ring-2 ring-white/30" aria-label="YouTube">
              <svg viewBox="0 0 24 24" fill="white" className="h-[18px] w-[18px]" aria-hidden>
                <path d="M8 5.5v13l11-6.5Z" />
              </svg>
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0a66c2] text-[13px] font-extrabold ring-2 ring-white/30" aria-label="LinkedIn">in</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-950 text-[14px] font-extrabold ring-2 ring-white/30" aria-label="X">𝕏</span>
          </div>
        </section>
      </div>

      <p className="text-xs text-slate-400">
        Mini-charts show real last-7-days activity in {timeZone}; a flat line means no activity yet.
      </p>
    </div>
  );
}
