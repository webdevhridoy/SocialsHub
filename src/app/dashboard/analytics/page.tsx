import Link from "next/link";
import { prisma } from "@/lib/db";
import { EDITOR_ROLES, MANAGER_ROLES, getActiveContext } from "@/lib/tenant";
import { loadAnalytics } from "@/lib/analytics-data";
import {
  DAY_NAMES_SHORT,
  formatDelta,
  formatHour,
  formatNumber,
  type DailySeriesPoint,
  type KpiValue,
} from "@/lib/analytics";
import {
  generateWeeklyReportAction,
  syncInsightsAction,
} from "@/lib/actions/analytics-actions";
import { formatDateTimeInTimeZone } from "@/lib/time";
import { Button, Card, FieldError, PageHeader, PlatformBadge, StatCard } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

const RANGES = [7, 28, 90] as const;

/**
 * Analytics (M7): reach/engagement/followers per active client for
 * 7/28/90 days with previous-period deltas, daily trend chart
 * (server-rendered SVG, no chart dependency), top posts, best-time
 * heatmap, platform split, and weekly report generation.
 * Data comes from Meta insights sync (manager+); accounts connected
 * before M7 must reconnect once for read_insights scopes.
 */
export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; error?: string; msg?: string }>;
}) {
  const params = await searchParams;
  const { workspace, client, membership } = await getActiveContext();

  if (!workspace || !membership) {
    return <p className="text-sm text-slate-600">No workspace selected.</p>;
  }
  if (!client) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-extrabold tracking-tight">Analytics</h1>
        <Card>
          <p className="text-sm text-slate-600">
            Add a client first — analytics shows one brand at a time.{" "}
            <Link href="/dashboard/clients" className="font-semibold text-brand-700 hover:underline">
              Go to Clients
            </Link>
          </p>
        </Card>
      </div>
    );
  }

  const rangeDays = RANGES.includes(Number(params.range) as (typeof RANGES)[number])
    ? Number(params.range)
    : 28;
  const canEdit = EDITOR_ROLES.includes(membership.role);
  const canManage = MANAGER_ROLES.includes(membership.role);
  const timeZone = client.timezone;

  const [data, latestReport] = await Promise.all([
    loadAnalytics({
      workspaceId: workspace.id,
      clientId: client.id,
      timeZone,
      rangeDays,
    }),
    prisma.report.findFirst({
      where: { workspaceId: workspace.id, clientId: client.id, type: "weekly" },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const kpiCards: Array<{ label: string; kpi: KpiValue; format?: (v: number | null) => string }> = [
    { label: "Followers (latest)", kpi: data.kpis.followers },
    { label: `Reach (${rangeDays}d)`, kpi: data.kpis.reach },
    { label: `Impressions (${rangeDays}d)`, kpi: data.kpis.impressions },
    { label: `Engaged users (${rangeDays}d)`, kpi: data.kpis.engagedUsers },
    {
      label: "Engagement rate",
      kpi: data.kpis.engagementRate,
      format: (v) => (v === null ? "—" : `${(v * 100).toFixed(1)}%`),
    },
    {
      label: `Comments (${rangeDays}d)`,
      kpi: { value: data.commentsReceived, previous: null, deltaPct: null },
    },
    {
      label: `Leads (${rangeDays}d)`,
      kpi: { value: data.leads, previous: null, deltaPct: null },
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title={`Content Analytics — ${client.name}`}
          subtitle={`${data.startKey} to ${data.todayKey} (${timeZone}) · compared with the previous ${rangeDays} days.`}
        />
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-slate-200 bg-white p-1 shadow-card">
            {RANGES.map((range) => (
              <Link
                key={range}
                href={`/dashboard/analytics?range=${range}`}
                className={`rounded-lg px-3 py-1 text-sm font-semibold transition ${
                  range === rangeDays
                    ? "bg-brand-600 text-white"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {range}d
              </Link>
            ))}
          </div>
          {canManage && data.accounts.length > 0 ? (
            <form action={syncInsightsAction}>
              <input type="hidden" name="clientId" value={client.id} />
              <input type="hidden" name="range" value={rangeDays} />
              <Button type="submit">Sync insights now</Button>
            </form>
          ) : null}
        </div>
      </div>

      <FieldError message={params.error} />
      {params.msg ? (
        <p className="rounded-2xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{params.msg}</p>
      ) : null}

      {data.accounts.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-600">
            No connected accounts for {client.name} yet. Connect Meta from the{" "}
            <Link href="/dashboard/accounts" className="font-semibold text-brand-700 hover:underline">
              Accounts page
            </Link>
            , then sync insights here. Accounts connected before analytics existed must
            reconnect once to grant insights permissions.
          </p>
        </Card>
      ) : !data.hasData ? (
        <Card>
          <p className="text-sm text-slate-600">
            Connected: {data.accounts.map((a) => a.name).join(", ")}. No insights synced
            yet{canManage ? " — click “Sync insights now” above." : " — ask a manager to sync insights."}{" "}
            If sync returns permission errors, reconnect the account once from the Accounts
            page (insights permissions were added in M7).
          </p>
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpiCards.map((card) => (
          <StatCard
            key={card.label}
            label={card.label}
            value={(card.format ?? formatNumber)(card.kpi.value)}
            sub={
              <span
                className={
                  card.kpi.deltaPct === null
                    ? "text-slate-400"
                    : card.kpi.deltaPct >= 0
                      ? "font-semibold text-emerald-600"
                      : "font-semibold text-red-600"
                }
              >
                {card.kpi.deltaPct === null
                  ? "vs previous: —"
                  : `${formatDelta(card.kpi.deltaPct)} vs previous ${rangeDays}d`}
              </span>
            }
          />
        ))}
      </div>

      <Card>
        <h2 className="mb-3 text-base font-bold tracking-tight">Daily reach &amp; engagement</h2>
        <TrendChart series={data.series} />
        <p className="mt-2 text-xs text-slate-500">
          Blue bars: reach · dark line: engaged users. Missing days show as zero until
          insights are synced.
        </p>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 text-base font-bold tracking-tight">Platform split</h2>
          {data.platformSplit.length === 0 ? (
            <p className="text-sm text-slate-600">No platform data synced yet.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {data.platformSplit.map((split) => (
                <li key={split.platform} className="flex justify-between gap-3">
                  <PlatformBadge platform={split.platform} />
                  <span className="text-slate-600">
                    reach {formatNumber(split.reach)} · engagement{" "}
                    {formatNumber(split.engagement)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <h2 className="mb-2 mt-6 text-base font-bold tracking-tight">Best posting times</h2>
          <p className="mb-2 text-xs text-slate-500">
            Median-based (one viral post cannot fake a best time) · based on{" "}
            {data.heatmap.sampleSize} published post(s) with synced insights.
          </p>
          {data.heatmap.topSlots.length === 0 ? (
            <p className="text-sm text-slate-600">
              Not enough published-post data yet — the heatmap fills in as post insights sync.
            </p>
          ) : (
            <ul className="mb-3 space-y-1 text-sm text-slate-700">
              {data.heatmap.topSlots.map((slot) => (
                <li key={`${slot.day}-${slot.hour}`}>
                  <span className="font-semibold">
                    {DAY_NAMES_SHORT[slot.day]} {formatHour(slot.hour)}
                  </span>{" "}
                  — median engagement {slot.medianEngagement} over {slot.postCount} post
                  {slot.postCount === 1 ? "" : "s"} · {slot.confidence} confidence
                </li>
              ))}
            </ul>
          )}
          <Heatmap grid={data.heatmap.grid} counts={data.heatmap.counts} max={data.heatmap.max} />
        </Card>

        <Card>
          <h2 className="mb-3 font-semibold">Weekly report</h2>
          {canEdit ? (
            <form action={generateWeeklyReportAction} className="mb-3">
              <input type="hidden" name="clientId" value={client.id} />
              <input type="hidden" name="range" value={rangeDays} />
              <Button type="submit" variant="secondary">
                Generate weekly report (last 7 days)
              </Button>
            </form>
          ) : null}
          {latestReport ? (
            <>
              <p className="mb-2 text-xs text-slate-500">
                Generated {formatDateTimeInTimeZone(latestReport.createdAt, timeZone)} — select
                all and copy for WhatsApp/email.
              </p>
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-800">
                {latestReport.content}
              </pre>
            </>
          ) : (
            <p className="text-sm text-slate-600">
              No report yet. Generate one after syncing insights — it summarizes followers,
              reach, engagement, top posts, leads and best times.
            </p>
          )}
        </Card>
      </div>

      <Card>
        <h2 className="mb-3 font-semibold">Top posts</h2>
        {data.ranked.length === 0 ? (
          <p className="text-sm text-slate-600">
            No post insights in this period yet — sync insights to rank recent posts.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-3">Post</th>
                  <th className="py-2 pr-3">Platform</th>
                  <th className="py-2 pr-3">Published</th>
                  <th className="py-2 pr-3">Reach</th>
                  <th className="py-2 pr-3">Engagement</th>
                  <th className="py-2">Rate</th>
                </tr>
              </thead>
              <tbody>
                {data.ranked.map((post) => (
                  <tr key={post.id} className="border-b border-slate-100 align-top">
                    <td className="max-w-xs py-2 pr-3">
                      {post.permalink ? (
                        <a
                          href={post.permalink}
                          target="_blank"
                          rel="noreferrer"
                          className="font-medium text-brand-700 hover:underline"
                        >
                          {(post.title ?? "Untitled post").slice(0, 90)}
                        </a>
                      ) : (
                        <span className="font-medium">
                          {(post.title ?? "Untitled post").slice(0, 90)}
                        </span>
                      )}
                      <span className="block text-xs text-slate-500">
                        {post.reactions} reactions · {post.comments} comments · {post.shares}{" "}
                        shares · {post.saves} saves
                      </span>
                    </td>
                    <td className="py-2 pr-3 capitalize">{post.platform}</td>
                    <td className="py-2 pr-3 text-slate-600">
                      {post.publishedAt
                        ? formatDateTimeInTimeZone(post.publishedAt, timeZone)
                        : "—"}
                    </td>
                    <td className="py-2 pr-3">{formatNumber(post.reach)}</td>
                    <td className="py-2 pr-3 font-semibold">{formatNumber(post.engagement)}</td>
                    <td className="py-2">
                      {post.engagementRate === null
                        ? "—"
                        : `${(post.engagementRate * 100).toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/** Server-rendered SVG: reach bars + engaged-users line. No deps. */
function TrendChart({ series }: { series: DailySeriesPoint[] }) {
  const width = 720;
  const height = 180;
  const pad = 8;
  const maxReach = Math.max(1, ...series.map((p) => p.reach));
  const maxEngaged = Math.max(1, ...series.map((p) => p.engagedUsers));
  const step = (width - pad * 2) / Math.max(1, series.length);
  const barWidth = Math.max(2, step * 0.65);
  const linePoints = series
    .map((point, i) => {
      const x = pad + step * i + step / 2;
      const y = height - pad - (point.engagedUsers / maxEngaged) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-44 w-full"
      role="img"
      aria-label={`Daily reach chart, max ${maxReach}`}
    >
      {series.map((point, i) => {
        const barHeight = (point.reach / maxReach) * (height - pad * 2);
        return (
          <rect
            key={point.dateKey}
            x={pad + step * i + (step - barWidth) / 2}
            y={height - pad - barHeight}
            width={barWidth}
            height={Math.max(0, barHeight)}
            rx={2}
            fill="#60a5fa"
            opacity={0.75}
          >
            <title>{`${point.dateKey}: reach ${point.reach}, engaged ${point.engagedUsers}`}</title>
          </rect>
        );
      })}
      <polyline points={linePoints} fill="none" stroke="#1d4ed8" strokeWidth={2} />
    </svg>
  );
}

/** 7×24 CSS heatmap; cell intensity = engagement share of the max. */
function Heatmap({
  grid,
  counts,
  max,
}: {
  grid: number[][];
  counts: number[][];
  max: number;
}) {
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[560px]">
        <div className="mb-1 grid grid-cols-[2.2rem_repeat(24,1fr)] gap-px text-center text-[9px] text-slate-400">
          <span />
          {Array.from({ length: 24 }, (_, hour) => (
            <span key={hour}>{hour % 3 === 0 ? hour : ""}</span>
          ))}
        </div>
        {grid.map((row, day) => (
          <div
            key={day}
            className="mb-px grid grid-cols-[2.2rem_repeat(24,1fr)] items-center gap-px"
          >
            <span className="text-[10px] font-medium text-slate-500">
              {DAY_NAMES_SHORT[day]}
            </span>
            {row.map((value, hour) => (
              <div
                key={hour}
                title={`${DAY_NAMES_SHORT[day]} ${formatHour(hour)}: engagement ${value} (${counts[day][hour]} post${counts[day][hour] === 1 ? "" : "s"})`}
                className="h-3.5 rounded-[2px]"
                style={{
                  backgroundColor:
                    value === 0 || max === 0
                      ? "#f1f5f9"
                      : `rgba(21, 135, 74, ${0.15 + 0.85 * (value / max)})`,
                }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
