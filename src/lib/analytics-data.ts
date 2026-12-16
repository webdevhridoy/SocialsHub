import "server-only";
import { prisma } from "@/lib/db";
import {
  aggregateKpis,
  bestTimeHeatmap,
  dailySeries,
  topPosts,
  type DailyInsightRow,
} from "@/lib/analytics";
import {
  addDaysToDateKey,
  dateKeyInTimeZone,
  startOfDayUtc,
} from "@/lib/time";

/**
 * Shared analytics queries (M7) for the analytics page and the weekly
 * report action. Caller must have already authorized workspace/client;
 * every query is scoped to that workspace+client.
 */

export async function loadAnalytics(options: {
  workspaceId: string;
  clientId: string;
  timeZone: string;
  rangeDays: number;
}) {
  const { workspaceId, clientId, timeZone, rangeDays } = options;
  const todayKey = dateKeyInTimeZone(new Date(), timeZone);
  const startKey = addDaysToDateKey(todayKey, -(rangeDays - 1));
  const prevEndKey = addDaysToDateKey(startKey, -1);
  const prevStartKey = addDaysToDateKey(prevEndKey, -(rangeDays - 1));
  const clientWhere = { workspaceId, clientId };
  const dateFilter = (fromKey: string, toKey: string) => ({
    gte: new Date(`${fromKey}T00:00:00.000Z`),
    lte: new Date(`${toKey}T00:00:00.000Z`),
  });

  const toRow = (r: {
    date: Date;
    followers: number | null;
    reach: number | null;
    impressions: number | null;
    profileViews: number | null;
    engagedUsers: number | null;
  }): DailyInsightRow => ({
    // DATE column comes back as UTC midnight of the calendar date.
    dateKey: r.date.toISOString().slice(0, 10),
    followers: r.followers,
    reach: r.reach,
    impressions: r.impressions,
    profileViews: r.profileViews,
    engagedUsers: r.engagedUsers,
  });

  const periodStartUtc = startOfDayUtc(startKey, timeZone);
  const periodEndUtc = startOfDayUtc(addDaysToDateKey(todayKey, 1), timeZone);
  const prevPeriodStartUtc = startOfDayUtc(prevStartKey, timeZone);

  const [
    dailyRowsRaw,
    prevRowsRaw,
    postInsights,
    accounts,
    commentsReceived,
    leads,
    prevCommentsReceived,
    prevLeads,
    postsPublished,
  ] = await Promise.all([
    prisma.accountInsightDaily.findMany({
      where: { ...clientWhere, date: dateFilter(startKey, todayKey) },
      orderBy: { date: "asc" },
    }),
    prisma.accountInsightDaily.findMany({
      where: { ...clientWhere, date: dateFilter(prevStartKey, prevEndKey) },
      orderBy: { date: "asc" },
    }),
    prisma.postInsight.findMany({
      where: {
        ...clientWhere,
        OR: [
          { publishedAt: { gte: periodStartUtc, lt: periodEndUtc } },
          { publishedAt: null },
        ],
      },
      include: { socialAccount: { select: { platform: true, name: true } } },
      orderBy: { engagement: "desc" },
      take: 100,
    }),
    prisma.socialAccount.findMany({
      where: { ...clientWhere, status: "connected" },
      select: { id: true, name: true, platform: true, lastSyncedAt: true },
      orderBy: { platform: "asc" },
    }),
    prisma.comment.count({
      where: {
        ...clientWhere,
        parentProviderId: null,
        providerCreatedAt: { gte: periodStartUtc, lt: periodEndUtc },
      },
    }),
    prisma.comment.count({
      where: {
        ...clientWhere,
        isLead: true,
        providerCreatedAt: { gte: periodStartUtc, lt: periodEndUtc },
      },
    }),
    prisma.comment.count({
      where: {
        ...clientWhere,
        parentProviderId: null,
        providerCreatedAt: { gte: prevPeriodStartUtc, lt: periodStartUtc },
      },
    }),
    prisma.comment.count({
      where: {
        ...clientWhere,
        isLead: true,
        providerCreatedAt: { gte: prevPeriodStartUtc, lt: periodStartUtc },
      },
    }),
    prisma.postDestination.count({
      where: {
        status: "published",
        publishedAt: { gte: periodStartUtc, lt: periodEndUtc },
        post: { workspaceId, clientId },
      },
    }),
  ]);

  const dailyRows = dailyRowsRaw.map(toRow);
  const prevRows = prevRowsRaw.map(toRow);
  const kpis = aggregateKpis(dailyRows, prevRows);
  const series = dailySeries(dailyRows, startKey, todayKey);

  const rankable = postInsights.map((p) => ({
    id: p.id,
    title: p.title,
    platform: p.socialAccount.platform,
    reach: p.reach,
    impressions: p.impressions,
    engagement: p.engagement,
    publishedAt: p.publishedAt,
    permalink: p.permalink,
    accountName: p.socialAccount.name,
    reactions: p.reactions,
    comments: p.comments,
    shares: p.shares,
    saves: p.saves,
  }));
  const ranked = topPosts(rankable, 10).map((r) => ({
    ...rankable.find((p) => p.id === r.id)!,
    engagementRate: r.engagementRate,
  }));

  const heatmap = bestTimeHeatmap(
    postInsights
      .filter((p) => p.publishedAt)
      .map((p) => ({ publishedAt: p.publishedAt!, engagement: p.engagement })),
    timeZone,
  );

  // Platform split from daily rows (reach) + post insights (engagement).
  const accountPlatform = new Map(accounts.map((a) => [a.id, a.platform]));
  const split = new Map<string, { platform: string; reach: number | null; impressions: number | null; engagement: number }>();
  for (const raw of dailyRowsRaw) {
    const platform = accountPlatform.get(raw.socialAccountId) ?? "unknown";
    const entry = split.get(platform) ?? { platform, reach: null, impressions: null, engagement: 0 };
    if (raw.reach !== null) entry.reach = (entry.reach ?? 0) + raw.reach;
    if (raw.impressions !== null) entry.impressions = (entry.impressions ?? 0) + raw.impressions;
    split.set(platform, entry);
  }
  for (const post of postInsights) {
    const platform = post.socialAccount.platform;
    const entry = split.get(platform) ?? { platform, reach: null, impressions: null, engagement: 0 };
    entry.engagement += post.engagement;
    split.set(platform, entry);
  }

  return {
    todayKey,
    startKey,
    prevStartKey,
    prevEndKey,
    periodStartUtc,
    periodEndUtc,
    dailyRows,
    kpis,
    series,
    ranked,
    heatmap,
    platformSplit: [...split.values()],
    accounts,
    commentsReceived,
    leads,
    prevCommentsReceived,
    prevLeads,
    postsPublished,
    hasData: dailyRows.length > 0 || postInsights.length > 0,
  };
}
