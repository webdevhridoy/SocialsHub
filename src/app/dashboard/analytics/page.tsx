import Link from "next/link";
import { prisma } from "@/lib/db";
import { EDITOR_ROLES, MANAGER_ROLES, getActiveContext } from "@/lib/tenant";
import { loadAnalytics } from "@/lib/analytics-data";
import { DAY_NAMES, DAY_NAMES_SHORT, deltaPct, formatDelta, formatHour, formatNumber, type DailySeriesPoint, type KpiValue } from "@/lib/analytics";
import { generateWeeklyReportAction, syncInsightsAction } from "@/lib/actions/analytics-actions";
import { formatDateTimeInTimeZone } from "@/lib/time";
import { Button, Card, FieldError } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";
const RANGES = [7, 28, 90] as const;

function fmtDate(key: string) {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ range?: string; error?: string; msg?: string }> }) {
  const params = await searchParams;
  const { workspace, client, membership } = await getActiveContext();
  if (!workspace || !membership) return <p className="text-sm text-slate-600">No workspace selected.</p>;
  if (!client) return (<div className="space-y-4"><h1 className="text-2xl font-extrabold">Content Analytics</h1><Card><p className="text-sm text-slate-600">Add a client first. <Link href="/dashboard/clients" className="font-semibold text-brand-700 hover:underline">Go to Clients</Link></p></Card></div>);

  const rangeDays = RANGES.includes(Number(params.range) as (typeof RANGES)[number]) ? Number(params.range) : 28;
  const canEdit = EDITOR_ROLES.includes(membership.role);
  const canManage = MANAGER_ROLES.includes(membership.role);
  const timeZone = client.timezone;
  const [data, latestReport] = await Promise.all([
    loadAnalytics({ workspaceId: workspace.id, clientId: client.id, timeZone, rangeDays }),
    prisma.report.findFirst({ where: { workspaceId: workspace.id, clientId: client.id, type: "weekly" }, orderBy: { createdAt: "desc" } }),
  ]);

  const commentsKpi: KpiValue = { value: data.commentsReceived, previous: data.prevCommentsReceived, deltaPct: deltaPct(data.commentsReceived, data.prevCommentsReceived) };
  const leadsKpi: KpiValue = { value: data.leads, previous: data.prevLeads, deltaPct: deltaPct(data.leads, data.prevLeads) };
  const kpis = [
    { label: "Followers (latest)", icon: "👥", chip: "bg-blue-50", kpi: data.kpis.followers },
    { label: "Reach", icon: "📣", chip: "bg-pink-50", kpi: data.kpis.reach },
    { label: "Impressions", icon: "👁", chip: "bg-emerald-50", kpi: data.kpis.impressions },
    { label: "Engaged users", icon: "👥", chip: "bg-purple-50", kpi: data.kpis.engagedUsers },
    { label: "Engagement rate", icon: "♥", chip: "bg-pink-50", kpi: data.kpis.engagementRate, format: (v: number | null) => v === null ? "—" : `${(v * 100).toFixed(1)}%` },
    { label: "Comments", icon: "💬", chip: "bg-blue-50", kpi: commentsKpi },
    { label: "Leads", icon: "▽", chip: "bg-cyan-50", kpi: leadsKpi },
  ];
  const totalImpressions = data.platformSplit.reduce((a, s) => a + (s.impressions ?? 0), 0);
  const best = data.heatmap.topSlots[0];
  const leader = [...data.platformSplit].sort((a, b) => b.engagement - a.engagement)[0];
  const recs: string[] = [];
  if (best) recs.push(`Post more on ${DAY_NAMES[best.day]} around ${formatHour(best.hour)} (median engagement ${best.medianEngagement}, ${best.confidence} confidence, ${best.postCount} posts)`);
  if (leader && leader.engagement > 0) recs.push(`${leader.platform[0].toUpperCase()}${leader.platform.slice(1)} drives the most engagement (${formatNumber(leader.engagement)}) — prioritise it`);
  if (data.kpis.engagementRate.deltaPct !== null && Math.abs(data.kpis.engagementRate.deltaPct) >= 0.05) recs.push(data.kpis.engagementRate.deltaPct >= 0 ? `Engagement rate up ${formatDelta(data.kpis.engagementRate.deltaPct)} vs previous ${rangeDays}d — keep the current content mix` : `Engagement rate down ${formatDelta(data.kpis.engagementRate.deltaPct)} vs previous ${rangeDays}d — try shorter video / stronger first line`);
  if (data.commentsReceived > 0) recs.push(`Reply to comments quickly — ${data.commentsReceived} received, ${data.leads} flagged as leads this period`);

  const tabs = [["Overview", "#overview"], ["Content", "#content"], ["Audience", "#audience"], ["Platform", "#platform"], ["Posts", "#posts"], ["Reports", "#reports"]] as const;

  return (
    <div className="space-y-5" id="overview">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-xl text-white shadow">▥</span>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Content Analytics — {client.name}</h1>
            <p className="text-sm text-slate-500">Track performance, engagement and growth across your connected platforms.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-1.5 shadow-card">
            <span className="px-2 text-sm font-medium text-slate-600">📅 {fmtDate(data.startKey)} – {fmtDate(data.todayKey)} ({rangeDays} days)</span>
            {RANGES.map((r) => (
              <Link key={r} href={`/dashboard/analytics?range=${r}`} className={`rounded-full px-2.5 py-1 text-xs font-bold ${r === rangeDays ? "bg-brand-600 text-white" : "text-slate-500 hover:bg-slate-100"}`}>{r}d</Link>
            ))}
          </div>
          {canManage && data.accounts.length > 0 ? (
            <form action={syncInsightsAction}>
              <input type="hidden" name="clientId" value={client.id} /><input type="hidden" name="range" value={rangeDays} />
              <Button type="submit" className="rounded-full">⟳ Sync insights now</Button>
            </form>
          ) : null}
        </div>
      </div>

      <nav className="flex flex-wrap gap-2">
        {tabs.map(([label, href], i) => (
          <a key={label} href={href} className={`rounded-full px-4 py-2 text-sm font-semibold ${i === 0 ? "bg-brand-600 text-white shadow" : "bg-white text-slate-600 shadow-card hover:text-brand-700"}`}>{label}</a>
        ))}
      </nav>

      <FieldError message={params.error} />
      {params.msg ? <p className="rounded-2xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{params.msg}</p> : null}
      {data.accounts.length === 0 ? (
        <Card><p className="text-sm text-slate-600">No connected accounts for {client.name} yet. Connect Meta from the <Link href="/dashboard/accounts" className="font-semibold text-brand-700 hover:underline">Accounts page</Link>, then sync insights here.</p></Card>
      ) : !data.hasData ? (
        <Card><p className="text-sm text-slate-600">Connected: {data.accounts.map((a) => a.name).join(", ")}. No insights synced yet{canManage ? " — click “Sync insights now”." : " — ask a manager to sync."} Permission errors? Reconnect once from Accounts.</p></Card>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          <div id="audience" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {kpis.slice(0, 4).map((c) => <KpiCard key={c.label} {...c} rangeDays={rangeDays} />)}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {kpis.slice(4).map((c) => <KpiCard key={c.label} {...c} rangeDays={rangeDays} />)}
          </div>

          <Card>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold">Daily reach &amp; engagement</h2>
              <p className="text-xs text-slate-500"><span className="text-blue-500">●</span> Reach&nbsp;&nbsp;<span className="text-purple-500">●</span> Engagement</p>
            </div>
            <TrendChart series={data.series} />
            <p className="mt-2 text-xs text-slate-400">Real synced daily data ({timeZone}). Missing days show as zero until synced.</p>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <h2 className="font-bold">◷ Best posting times</h2>
              <p className="mb-3 text-xs text-slate-500">Median-based on {data.heatmap.sampleSize} published post(s) with insights — one viral post cannot fake a best time.</p>
              {best ? <p className="mb-3 text-sm">Best: <b>{DAY_NAMES[best.day]} {formatHour(best.hour)}</b> · median {best.medianEngagement} · {best.confidence} confidence</p> : <p className="mb-3 text-sm text-slate-500">Not enough published-post data yet.</p>}
              <Heatmap grid={data.heatmap.grid} counts={data.heatmap.counts} max={data.heatmap.max} />
              <p className="mt-2 flex justify-between text-[11px] text-slate-400"><span>○ Lower engagement</span><span><span className="text-blue-600">●</span> Higher engagement</span></p>
            </Card>
            <Card id="reports">
              <h2 className="font-bold">▤ Weekly report</h2>
              <p className="mb-3 mt-1 text-sm text-slate-500">Get a summary of your performance, top content and key insights for the last 7 days.</p>
              {canEdit ? (
                <form action={generateWeeklyReportAction}>
                  <input type="hidden" name="clientId" value={client.id} /><input type="hidden" name="range" value={rangeDays} />
                  <Button type="submit" variant="secondary" className="w-full text-brand-700">▥ Generate weekly report (last 7 days)</Button>
                </form>
              ) : null}
              {latestReport ? (
                <><p className="mb-2 mt-3 text-xs text-slate-500">Generated {formatDateTimeInTimeZone(latestReport.createdAt, timeZone)} — copy for WhatsApp/email.</p>
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs leading-relaxed">{latestReport.content}</pre></>
              ) : <p className="mt-3 text-sm text-slate-500">No report yet — generate one after syncing insights.</p>}
            </Card>
          </div>
        </div>

        <div className="space-y-5">
          <Card id="platform">
            <h2 className="mb-3 font-bold">Platform split</h2>
            {totalImpressions === 0 ? <p className="text-sm text-slate-500">No impression data synced yet.</p> : (
              <div className="flex items-center gap-4">
                <Donut parts={data.platformSplit.map((s) => ({ platform: s.platform, value: s.impressions ?? 0 }))} total={totalImpressions} />
                <ul className="space-y-2 text-sm">
                  {data.platformSplit.map((s) => (
                    <li key={s.platform} className="flex items-center gap-2">
                      <span className={`flex h-6 w-6 items-center justify-center rounded-md text-xs font-bold text-white ${s.platform === "instagram" ? "bg-pink-500" : "bg-blue-600"}`}>{s.platform === "instagram" ? "◎" : "f"}</span>
                      <span className="capitalize">{s.platform}</span>
                      <b className="ml-auto">{totalImpressions ? Math.round(((s.impressions ?? 0) / totalImpressions) * 100) : 0}%</b>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>

          <Card id="posts">
            <h2 className="mb-3 font-bold">Top posts <span className="font-medium text-slate-400">(by engagement)</span></h2>
            {data.ranked.length === 0 ? <p className="text-sm text-slate-500">No post insights in this period yet — sync insights to rank posts.</p> : (
              <ul className="space-y-4">
                {data.ranked.slice(0, 5).map((post) => (
                  <li key={post.id} className="flex gap-3">
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-100 to-blue-100 text-lg">🌱</span>
                    <div className="min-w-0 text-sm">
                      {post.permalink ? <a href={post.permalink} target="_blank" rel="noreferrer" className="block truncate font-semibold hover:text-brand-700">{post.title ?? "Untitled post"}</a> : <p className="truncate font-semibold">{post.title ?? "Untitled post"}</p>}
                      <p className="text-xs text-slate-400">{post.publishedAt ? formatDateTimeInTimeZone(post.publishedAt, timeZone) : "—"} · <span className="capitalize">{post.platform}</span></p>
                      <p className="mt-0.5 text-xs text-slate-500">👁 {formatNumber(post.reach)}&nbsp;&nbsp;♥ {formatNumber(post.reactions)}&nbsp;&nbsp;💬 {formatNumber(post.comments)}&nbsp;&nbsp;↗ {formatNumber(post.shares)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div id="content" className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
              {data.postsPublished} post(s) published in this period · {data.accounts.length} connected account(s)
            </div>
          </Card>
        </div>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-lg">💡</span>
            <div><h2 className="font-bold">Insights &amp; recommendations</h2><p className="text-xs text-slate-500">Derived from your real synced data only.</p></div>
          </div>
          {recs.length === 0 ? <p className="text-sm text-slate-500">Sync insights and publish posts — recommendations appear from real data, never invented.</p> :
            recs.slice(0, 3).map((r) => <p key={r} className="flex max-w-xs items-start gap-2 text-sm"><span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-[11px] text-white">✓</span>{r}</p>)}
        </div>
      </Card>
    </div>
  );
}

function KpiCard({ label, icon, chip, kpi, format, rangeDays }: { label: string; icon: string; chip: string; kpi: KpiValue; format?: (v: number | null) => string; rangeDays: number }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card">
      <div className="flex items-start gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${chip}`}>{icon}</span>
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-500">{label}</p>
          <p className="flex flex-wrap items-center gap-2 text-2xl font-extrabold tracking-tight">
            {(format ?? formatNumber)(kpi.value)}
            {kpi.deltaPct !== null ? <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${kpi.deltaPct >= 0 ? "bg-emerald-50 text-emerald-600" : "bg-red-50 text-red-600"}`}>{kpi.deltaPct >= 0 ? "▲" : "▼"} {formatDelta(kpi.deltaPct)}</span> : null}
          </p>
          <p className="text-[11px] text-slate-400">{kpi.deltaPct === null ? "no previous-period data" : `vs previous ${rangeDays} days`}</p>
        </div>
      </div>
    </div>
  );
}

function Donut({ parts, total }: { parts: Array<{ platform: string; value: number }>; total: number }) {
  const colors: Record<string, string> = { facebook: "#2563eb", instagram: "#db2777" };
  const r = 52, c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg viewBox="0 0 140 140" className="h-36 w-36 shrink-0" role="img" aria-label={`Total impressions ${total}`}>
      <circle cx="70" cy="70" r={r} fill="none" stroke="#eef2f7" strokeWidth="16" />
      {parts.map((p) => {
        const frac = total ? p.value / total : 0;
        const el = <circle key={p.platform} cx="70" cy="70" r={r} fill="none" stroke={colors[p.platform] ?? "#94a3b8"} strokeWidth="16" strokeDasharray={`${frac * c} ${c}`} strokeDashoffset={-offset * c} transform="rotate(-90 70 70)" />;
        offset += frac;
        return el;
      })}
      <text x="70" y="68" textAnchor="middle" className="fill-slate-900 text-[17px] font-extrabold">{formatNumber(total)}</text>
      <text x="70" y="84" textAnchor="middle" className="fill-slate-400 text-[9px]">Total Impressions</text>
    </svg>
  );
}

function TrendChart({ series }: { series: DailySeriesPoint[] }) {
  const width = 760, height = 220, padL = 44, padB = 26, padT = 10;
  const maxReach = Math.max(1, ...series.map((p) => p.reach));
  const maxEngaged = Math.max(1, ...series.map((p) => p.engagedUsers));
  const step = (width - padL - 8) / Math.max(1, series.length);
  const barWidth = Math.max(2, step * 0.6);
  const y = (v: number, max: number) => height - padB - (v / max) * (height - padB - padT);
  const line = series.map((p, i) => `${(padL + step * i + step / 2).toFixed(1)},${y(p.engagedUsers, maxEngaged).toFixed(1)}`).join(" ");
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxReach * f));
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-56 w-full" role="img" aria-label={`Daily reach chart, max ${maxReach}`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={padL} x2={width - 8} y1={y(t, maxReach)} y2={y(t, maxReach)} stroke="#eef2f7" />
          <text x={padL - 6} y={y(t, maxReach) + 3} textAnchor="end" className="fill-slate-400 text-[10px]">{t >= 1000 ? `${Math.round(t / 100) / 10}K` : t}</text>
        </g>
      ))}
      {series.map((p, i) => (
        <rect key={p.dateKey} x={padL + step * i + (step - barWidth) / 2} y={y(p.reach, maxReach)} width={barWidth} height={Math.max(0, height - padB - y(p.reach, maxReach))} rx={2} fill="#93c5fd" opacity={0.8}>
          <title>{`${p.dateKey}: reach ${p.reach}, engaged ${p.engagedUsers}`}</title>
        </rect>
      ))}
      <polyline points={line} fill="none" stroke="#9333ea" strokeWidth={2} />
      {series.map((p, i) => i % Math.ceil(series.length / 7 || 1) === 0 ? (
        <text key={p.dateKey} x={padL + step * i + step / 2} y={height - 6} textAnchor="middle" className="fill-slate-400 text-[10px]">{fmtDate(p.dateKey).replace(/, \d{4}$/, "")}</text>
      ) : null)}
    </svg>
  );
}

function Heatmap({ grid, counts, max }: { grid: number[][]; counts: number[][]; max: number }) {
  const hours = Array.from({ length: 13 }, (_, i) => i + 9); // 9AM–9PM like reference
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[420px]">
        <div className="mb-1 grid grid-cols-[2rem_repeat(13,1fr)] gap-1 text-center text-[9px] text-slate-400">
          <span />{hours.map((h) => <span key={h}>{h === 12 ? "12 PM" : h < 12 ? `${h} AM` : `${h - 12} PM`}</span>)}
        </div>
        {grid.map((row, day) => (
          <div key={day} className="mb-1 grid grid-cols-[2rem_repeat(13,1fr)] items-center gap-1">
            <span className="text-[10px] font-medium text-slate-500">{DAY_NAMES_SHORT[day]}</span>
            {hours.map((hour) => {
              const value = row[hour];
              return <div key={hour} title={`${DAY_NAMES_SHORT[day]} ${formatHour(hour)}: median engagement ${value} (${counts[day][hour]} posts)`} className="h-4 rounded" style={{ backgroundColor: value === 0 || max === 0 ? "#eef4fb" : `rgba(37,99,235,${0.18 + 0.82 * (value / max)})` }} />;
            })}
          </div>
        ))}
        <p className="mt-1 text-[10px] text-slate-400">Showing 9 AM–9 PM; full 24h data is in the weekly report.</p>
      </div>
    </div>
  );
}
