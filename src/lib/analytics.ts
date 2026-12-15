import {
  addDaysToDateKey,
  dateKeyInTimeZone,
  dayOfWeek,
  zonedParts,
} from "@/lib/time";

/**
 * Analytics aggregation (M7). Pure functions, no DB/network —
 * covered by scripts/test-analytics.ts.
 *
 * Conventions: null metric = Meta did not provide it (never silently
 * treated as a real zero in averages; sums skip nulls but report how
 * many values contributed). Delta % is null when the previous period
 * is zero/missing, so the UI shows "—" instead of Infinity.
 */

export interface DailyInsightRow {
  dateKey: string; // YYYY-MM-DD
  followers: number | null;
  reach: number | null;
  impressions: number | null;
  profileViews: number | null;
  engagedUsers: number | null;
}

export interface KpiValue {
  value: number | null;
  previous: number | null;
  /** Percent change vs previous period; null when not computable. */
  deltaPct: number | null;
}

export interface Kpis {
  followers: KpiValue; // latest snapshot in period
  reach: KpiValue; // sum of daily reach
  impressions: KpiValue;
  profileViews: KpiValue;
  engagedUsers: KpiValue;
  engagementRate: KpiValue; // engagedUsers / reach, 0..1
}

export function deltaPct(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

function sumMetric(
  rows: DailyInsightRow[],
  key: "reach" | "impressions" | "profileViews" | "engagedUsers",
): number | null {
  let total = 0;
  let seen = false;
  for (const row of rows) {
    const value = row[key];
    if (value === null) continue;
    total += value;
    seen = true;
  }
  return seen ? total : null;
}

function latestFollowers(rows: DailyInsightRow[]): number | null {
  let best: DailyInsightRow | null = null;
  for (const row of rows) {
    if (row.followers === null) continue;
    if (!best || row.dateKey > best.dateKey) best = row;
  }
  return best?.followers ?? null;
}

function kpi(current: number | null, previous: number | null): KpiValue {
  return { value: current, previous, deltaPct: deltaPct(current, previous) };
}

export function aggregateKpis(rows: DailyInsightRow[], prevRows: DailyInsightRow[]): Kpis {
  const reach = sumMetric(rows, "reach");
  const prevReach = sumMetric(prevRows, "reach");
  const engaged = sumMetric(rows, "engagedUsers");
  const prevEngaged = sumMetric(prevRows, "engagedUsers");
  return {
    followers: kpi(latestFollowers(rows), latestFollowers(prevRows)),
    reach: kpi(reach, prevReach),
    impressions: kpi(sumMetric(rows, "impressions"), sumMetric(prevRows, "impressions")),
    profileViews: kpi(sumMetric(rows, "profileViews"), sumMetric(prevRows, "profileViews")),
    engagedUsers: kpi(engaged, prevEngaged),
    engagementRate: kpi(engagementRate(engaged, reach), engagementRate(prevEngaged, prevReach)),
  };
}

/** engaged / reach as 0..1; null when reach is missing or zero. */
export function engagementRate(
  engaged: number | null,
  reach: number | null,
): number | null {
  if (engaged === null || reach === null || reach === 0) return null;
  return engaged / reach;
}

export interface DailySeriesPoint {
  dateKey: string;
  reach: number;
  impressions: number;
  engagedUsers: number;
}

/**
 * One point per calendar day from startKey..endKey inclusive, summing
 * rows across accounts per day and filling missing days with zeros
 * (chart-friendly). Days outside the range are ignored.
 */
export function dailySeries(
  rows: DailyInsightRow[],
  startKey: string,
  endKey: string,
): DailySeriesPoint[] {
  const byDay = new Map<string, DailySeriesPoint>();
  for (const row of rows) {
    if (row.dateKey < startKey || row.dateKey > endKey) continue;
    const point =
      byDay.get(row.dateKey) ??
      { dateKey: row.dateKey, reach: 0, impressions: 0, engagedUsers: 0 };
    point.reach += row.reach ?? 0;
    point.impressions += row.impressions ?? 0;
    point.engagedUsers += row.engagedUsers ?? 0;
    byDay.set(row.dateKey, point);
  }
  const points: DailySeriesPoint[] = [];
  let key = startKey;
  // Bounded loop: ranges are 7/28/90 days in the UI; 400 is a hard stop.
  for (let i = 0; i < 400 && key <= endKey; i++) {
    points.push(
      byDay.get(key) ?? { dateKey: key, reach: 0, impressions: 0, engagedUsers: 0 },
    );
    key = addDaysToDateKey(key, 1);
  }
  return points;
}

export interface HeatmapPost {
  publishedAt: Date;
  engagement: number;
}

export interface HeatmapSlot {
  day: number; // 0 = Sunday … 6 = Saturday
  hour: number; // 0-23 in the client timezone
  totalEngagement: number;
  postCount: number;
  avgEngagement: number;
  /** Median engagement — one viral post cannot dominate the slot. */
  medianEngagement: number;
  /** Honest sample-size confidence: low n<3, medium n<6, high n>=6. */
  confidence: "low" | "medium" | "high";
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function confidenceForSample(n: number): "low" | "medium" | "high" {
  return n >= 6 ? "high" : n >= 3 ? "medium" : "low";
}

export interface BestTimeHeatmap {
  /** grid[day][hour] = median engagement (outlier-resistant). */
  grid: number[][];
  counts: number[][];
  max: number;
  topSlots: HeatmapSlot[];
  /** Total posts the heatmap is based on. */
  sampleSize: number;
}

/**
 * Best-posting-time heatmap from past posts: engagement bucketed by
 * weekday × hour in the client timezone. Slots rank by MEDIAN
 * engagement so one viral outlier cannot fake a best time; sample
 * size + confidence are reported honestly.
 */
export function bestTimeHeatmap(
  posts: HeatmapPost[],
  timeZone: string,
  topCount = 3,
): BestTimeHeatmap {
  const buckets = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => [] as number[]),
  );
  for (const post of posts) {
    const day = dayOfWeek(dateKeyInTimeZone(post.publishedAt, timeZone));
    const hour = zonedParts(post.publishedAt, timeZone).hour;
    buckets[day][hour].push(post.engagement);
  }
  const grid = buckets.map((row) => row.map((values) => median(values)));
  const counts = buckets.map((row) => row.map((values) => values.length));
  let max = 0;
  const slots: HeatmapSlot[] = [];
  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 24; hour++) {
      const values = buckets[day][hour];
      if (values.length === 0) continue;
      const med = median(values);
      max = Math.max(max, med);
      const total = values.reduce((a, b) => a + b, 0);
      slots.push({
        day,
        hour,
        totalEngagement: total,
        postCount: values.length,
        avgEngagement: total / values.length,
        medianEngagement: med,
        confidence: confidenceForSample(values.length),
      });
    }
  }
  // Rank by median first (viral-outlier resistant), then sample size.
  slots.sort(
    (a, b) =>
      b.medianEngagement - a.medianEngagement ||
      b.postCount - a.postCount ||
      b.totalEngagement - a.totalEngagement,
  );
  return { grid, counts, max, topSlots: slots.slice(0, topCount), sampleSize: posts.length };
}

export interface RankablePost {
  id: string;
  title: string | null;
  platform: string;
  reach: number | null;
  impressions: number | null;
  engagement: number;
  publishedAt: Date | null;
}

export interface RankedPost extends RankablePost {
  engagementRate: number | null;
}

/** Top posts by engagement, then reach; rate = engagement / reach. */
export function topPosts(posts: RankablePost[], limit = 10): RankedPost[] {
  return [...posts]
    .sort(
      (a, b) =>
        b.engagement - a.engagement || (b.reach ?? 0) - (a.reach ?? 0),
    )
    .slice(0, limit)
    .map((post) => ({
      ...post,
      engagementRate: engagementRate(post.engagement, post.reach),
    }));
}

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const DAY_NAMES_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function formatHour(hour: number): string {
  const suffix = hour < 12 ? "AM" : "PM";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:00 ${suffix}`;
}

export function formatNumber(value: number | null): string {
  if (value === null) return "—";
  return value.toLocaleString("en-US");
}

export function formatDelta(delta: number | null): string {
  if (delta === null) return "—";
  const sign = delta > 0 ? "+" : "";
  return `${sign}${delta.toFixed(1)}%`;
}

export interface WeeklyReportInput {
  clientName: string;
  periodStartKey: string;
  periodEndKey: string;
  kpis: Kpis;
  postsPublished: number;
  commentsReceived: number;
  leads: number;
  topPosts: RankedPost[];
  bestSlots: HeatmapSlot[];
  platformSplit: Array<{ platform: string; reach: number | null; engagement: number }>;
}

/**
 * Weekly client report in Markdown — English headings with a Bangla
 * greeting line, copy-friendly for WhatsApp/email. Only real numbers
 * from synced data; missing metrics say "no data" honestly.
 */
export function buildWeeklyReportMarkdown(input: WeeklyReportInput): string {
  const { kpis } = input;
  const lines: string[] = [
    `# ${input.clientName} — Weekly Social Media Report`,
    `আসসালামু আলাইকুম! Here is this week's performance summary.`,
    ``,
    `**Period:** ${input.periodStartKey} to ${input.periodEndKey}`,
    ``,
    `## Summary (সারসংক্ষেপ)`,
    `- Followers: ${formatNumber(kpis.followers.value)} (${formatDelta(kpis.followers.deltaPct)} vs previous week)`,
    `- Reach: ${formatNumber(kpis.reach.value)} (${formatDelta(kpis.reach.deltaPct)})`,
    `- Impressions: ${formatNumber(kpis.impressions.value)} (${formatDelta(kpis.impressions.deltaPct)})`,
    `- Engaged users: ${formatNumber(kpis.engagedUsers.value)} (${formatDelta(kpis.engagedUsers.deltaPct)})`,
    `- Engagement rate: ${
      kpis.engagementRate.value === null
        ? "no data"
        : `${(kpis.engagementRate.value * 100).toFixed(1)}%`
    }`,
    `- Posts published: ${input.postsPublished}`,
    `- Comments received: ${input.commentsReceived} (leads: ${input.leads})`,
    ``,
    `## Platform split`,
  ];
  if (input.platformSplit.length === 0) {
    lines.push(`- No platform data synced yet.`);
  } else {
    for (const split of input.platformSplit) {
      lines.push(
        `- ${split.platform}: reach ${formatNumber(split.reach)}, engagement ${formatNumber(split.engagement)}`,
      );
    }
  }
  lines.push(``, `## Top posts (সেরা পোস্ট)`);
  if (input.topPosts.length === 0) {
    lines.push(`- No post insights yet — sync insights to fill this section.`);
  } else {
    input.topPosts.slice(0, 5).forEach((post, i) => {
      const title = (post.title ?? "Untitled post").slice(0, 80);
      lines.push(
        `${i + 1}. [${post.platform}] ${title} — reach ${formatNumber(post.reach)}, engagement ${formatNumber(post.engagement)}`,
      );
    });
  }
  lines.push(``, `## Best posting times (সেরা সময়)`);
  if (input.bestSlots.length === 0) {
    lines.push(`- Not enough published-post data yet.`);
  } else {
    for (const slot of input.bestSlots) {
      lines.push(
        `- ${DAY_NAMES[slot.day]} around ${formatHour(slot.hour)} (median engagement ${slot.medianEngagement} over ${slot.postCount} post${slot.postCount === 1 ? "" : "s"}, ${slot.confidence} confidence)`,
      );
    }
  }
  lines.push(``, `ধন্যবাদ! — SocialsHub`);
  return lines.join("\n");
}
