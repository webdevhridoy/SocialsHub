import "server-only";
import type { SocialAccount } from "@prisma/client";
import { prisma } from "@/lib/db";
import { decryptToken } from "@/lib/crypto";
import { META_GRAPH_VERSION } from "@/lib/providers/meta";
import { dateKeyInTimeZone } from "@/lib/time";

/**
 * Meta Graph insights sync (M7), server-only.
 *
 * Permissions: read_insights (FB Page) + instagram_manage_insights (IG),
 * added to META_SCOPES in M7 — accounts connected before M7 must
 * reconnect once. Meta deprecates/renames insight metrics regularly and
 * availability varies by account, so every metric is fetched
 * independently: one unavailable metric records null + a warning,
 * never failing the whole sync. Typed results, nothing thrown to UI.
 *
 * Daily rows are keyed by the client-timezone calendar date. Account
 * insights use period=day with since/until covering the last 28 days;
 * followers is a current snapshot stored on today's row.
 */

const GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
const ACCOUNT_DAYS = 28;
const POSTS_PER_SYNC = 25;

export interface InsightsSyncResult {
  ok: boolean;
  accountId: string;
  accountName: string;
  dailyRows: number;
  postRows: number;
  warnings: string[];
  error?: string;
}

interface GraphErrorBody {
  error?: { message?: string; code?: number };
}

class GraphInsightsError extends Error {
  readonly code: number | null;
  constructor(message: string, code: number | null) {
    super(message);
    this.code = code;
  }
}

async function graphGet<T>(
  path: string,
  accessToken: string,
  params: Record<string, string> = {},
): Promise<T> {
  const url = new URL(`${GRAPH_BASE}${path}`);
  for (const [key, value] of Object.entries({ ...params, access_token: accessToken })) {
    url.searchParams.set(key, value);
  }
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store" });
  } catch {
    throw new GraphInsightsError("Could not reach Meta Graph API. Please try again.", null);
  }
  const body = (await response.json().catch(() => ({}))) as T & GraphErrorBody;
  if (!response.ok || body.error) {
    const code = body.error?.code ?? null;
    let message = body.error?.message ?? `Meta Graph API error (HTTP ${response.status}).`;
    if (code === 200 || code === 10 || code === 100) {
      message +=
        " This usually means the account was connected before insights permissions were added — reconnect it from the Accounts page.";
    }
    if (code === 190) {
      message += " The access token is invalid or expired — reconnect the account.";
    }
    throw new GraphInsightsError(message, code);
  }
  return body;
}

function accountToken(account: SocialAccount): string {
  if (!account.accessTokenEncrypted) {
    throw new GraphInsightsError(
      `${account.name} has no stored token — reconnect it from the Accounts page.`,
      null,
    );
  }
  return decryptToken(account.accessTokenEncrypted);
}

interface InsightValue {
  value?: number | Record<string, number>;
  end_time?: string;
}
interface InsightMetric {
  name?: string;
  values?: InsightValue[];
  total_value?: { value?: number };
}
interface InsightsResponse {
  data?: InsightMetric[];
}

function numericValue(value: InsightValue["value"]): number | null {
  if (typeof value === "number") return value;
  if (value && typeof value === "object") {
    // Some metrics return a breakdown object; sum its parts.
    const parts = Object.values(value).filter((v) => typeof v === "number");
    return parts.length ? parts.reduce((a, b) => a + b, 0) : null;
  }
  return null;
}

/**
 * Fetch one metric as dateKey -> value. Returns null (with warning
 * recorded by caller) when Meta rejects/unavailable for this account.
 */
async function fetchDailyMetric(
  path: string,
  token: string,
  metric: string,
  timeZone: string,
  extraParams: Record<string, string> = {},
): Promise<Map<string, number> | null> {
  const since = Math.floor(Date.now() / 1000) - ACCOUNT_DAYS * 86400;
  const body = await graphGet<InsightsResponse>(path, token, {
    metric,
    period: "day",
    since: String(since),
    ...extraParams,
  });
  const values = body.data?.[0]?.values ?? [];
  const byDay = new Map<string, number>();
  for (const entry of values) {
    const value = numericValue(entry.value);
    if (value === null || !entry.end_time) continue;
    // end_time is the end of the day bucket; attribute to the day that
    // just ended in the client timezone (end_time minus 1 second).
    const dayKey = dateKeyInTimeZone(
      new Date(new Date(entry.end_time).getTime() - 1000),
      timeZone,
    );
    byDay.set(dayKey, value);
  }
  return byDay;
}

/** Fetch one lifetime/total metric value for a post/media. */
async function fetchPostMetric(
  path: string,
  token: string,
  metric: string,
): Promise<number | null> {
  const body = await graphGet<InsightsResponse>(path, token, { metric });
  const entry = body.data?.[0];
  if (!entry) return null;
  if (typeof entry.total_value?.value === "number") return entry.total_value.value;
  const last = entry.values?.[entry.values.length - 1];
  return numericValue(last?.value);
}

type DailyField = "reach" | "impressions" | "profileViews" | "engagedUsers";

const FB_ACCOUNT_METRICS: Array<[string, DailyField]> = [
  ["page_impressions_unique", "reach"],
  ["page_impressions", "impressions"],
  ["page_post_engagements", "engagedUsers"],
  ["page_views_total", "profileViews"],
];
const IG_ACCOUNT_METRICS: Array<[string, DailyField]> = [
  ["reach", "reach"],
  ["impressions", "impressions"],
  ["profile_views", "profileViews"],
  ["accounts_engaged", "engagedUsers"],
];

async function syncAccountDaily(
  account: SocialAccount,
  token: string,
  timeZone: string,
  warnings: string[],
): Promise<number> {
  const isFb = account.platform === "facebook";
  const metrics = isFb ? FB_ACCOUNT_METRICS : IG_ACCOUNT_METRICS;
  const path = `/${account.externalId}/insights`;
  const perDay = new Map<string, Partial<Record<DailyField, number>>>();

  for (const [metric, field] of metrics) {
    try {
      const byDay = await fetchDailyMetric(path, token, metric, timeZone);
      if (!byDay || byDay.size === 0) {
        warnings.push(`${account.name}: metric ${metric} returned no data.`);
        continue;
      }
      for (const [dayKey, value] of byDay) {
        const entry = perDay.get(dayKey) ?? {};
        entry[field] = value;
        perDay.set(dayKey, entry);
      }
    } catch (error) {
      warnings.push(
        `${account.name}: metric ${metric} unavailable (${error instanceof Error ? error.message : "error"}).`,
      );
    }
  }

  // Followers snapshot: Page followers_count/fan_count, IG followers_count.
  let followers: number | null = null;
  try {
    const fields = isFb ? "followers_count,fan_count" : "followers_count";
    const info = await graphGet<{ followers_count?: number; fan_count?: number }>(
      `/${account.externalId}`,
      token,
      { fields },
    );
    followers = info.followers_count ?? info.fan_count ?? null;
  } catch (error) {
    warnings.push(
      `${account.name}: followers count unavailable (${error instanceof Error ? error.message : "error"}).`,
    );
  }
  const todayKey = dateKeyInTimeZone(new Date(), timeZone);
  if (followers !== null && !perDay.has(todayKey)) perDay.set(todayKey, {});

  let rows = 0;
  for (const [dayKey, fields] of perDay) {
    const date = new Date(`${dayKey}T00:00:00.000Z`);
    const data = {
      reach: fields.reach ?? undefined,
      impressions: fields.impressions ?? undefined,
      profileViews: fields.profileViews ?? undefined,
      engagedUsers: fields.engagedUsers ?? undefined,
      ...(dayKey === todayKey && followers !== null ? { followers } : {}),
    };
    await prisma.accountInsightDaily.upsert({
      where: { socialAccountId_date: { socialAccountId: account.id, date } },
      update: data,
      create: {
        workspaceId: account.workspaceId,
        clientId: account.clientId,
        socialAccountId: account.id,
        date,
        followers: dayKey === todayKey ? followers : null,
        reach: fields.reach ?? null,
        impressions: fields.impressions ?? null,
        profileViews: fields.profileViews ?? null,
        engagedUsers: fields.engagedUsers ?? null,
      },
    });
    rows += 1;
  }
  return rows;
}

interface FbPost {
  id: string;
  message?: string;
  created_time?: string;
  permalink_url?: string;
  shares?: { count?: number };
  reactions?: { summary?: { total_count?: number } };
  comments?: { summary?: { total_count?: number } };
}
interface IgMedia {
  id: string;
  caption?: string;
  timestamp?: string;
  permalink?: string;
  like_count?: number;
  comments_count?: number;
  media_type?: string;
}

async function upsertPostInsight(
  account: SocialAccount,
  providerPostId: string,
  fields: {
    title: string | null;
    permalink: string | null;
    publishedAt: Date | null;
    reach: number | null;
    impressions: number | null;
    reactions: number;
    comments: number;
    shares: number;
    saves: number;
    videoViews: number | null;
    clicks: number | null;
  },
): Promise<void> {
  const engagement =
    fields.reactions + fields.comments + fields.shares + fields.saves + (fields.clicks ?? 0);
  // Link to our own destination when we published this post.
  const destination = await prisma.postDestination.findFirst({
    where: { socialAccountId: account.id, externalPostId: providerPostId },
    select: { id: true },
  });
  const data = { ...fields, engagement, fetchedAt: new Date() };
  await prisma.postInsight.upsert({
    where: {
      socialAccountId_providerPostId: {
        socialAccountId: account.id,
        providerPostId,
      },
    },
    update: { ...data, postDestinationId: destination?.id ?? undefined },
    create: {
      workspaceId: account.workspaceId,
      clientId: account.clientId,
      socialAccountId: account.id,
      postDestinationId: destination?.id ?? null,
      providerPostId,
      ...data,
    },
  });
}

async function syncPostInsights(
  account: SocialAccount,
  token: string,
  warnings: string[],
): Promise<number> {
  let rows = 0;
  if (account.platform === "facebook") {
    const posts = await graphGet<{ data?: FbPost[] }>(
      `/${account.externalId}/posts`,
      token,
      {
        fields:
          "id,message,created_time,permalink_url,shares,reactions.summary(true),comments.summary(true)",
        limit: String(POSTS_PER_SYNC),
      },
    );
    for (const post of posts.data ?? []) {
      let reach: number | null = null;
      let impressions: number | null = null;
      let clicks: number | null = null;
      let videoViews: number | null = null;
      // Per-metric try: unavailable post metrics stay null.
      for (const [metric, assign] of [
        ["post_impressions_unique", (v: number | null) => (reach = v)],
        ["post_impressions", (v: number | null) => (impressions = v)],
        ["post_clicks", (v: number | null) => (clicks = v)],
        ["post_video_views", (v: number | null) => (videoViews = v)],
      ] as Array<[string, (v: number | null) => void]>) {
        try {
          assign(await fetchPostMetric(`/${post.id}/insights`, token, metric));
        } catch {
          assign(null);
        }
      }
      await upsertPostInsight(account, post.id, {
        title: post.message?.slice(0, 280) ?? null,
        permalink: post.permalink_url ?? null,
        publishedAt: post.created_time ? new Date(post.created_time) : null,
        reach,
        impressions,
        reactions: post.reactions?.summary?.total_count ?? 0,
        comments: post.comments?.summary?.total_count ?? 0,
        shares: post.shares?.count ?? 0,
        saves: 0,
        videoViews,
        clicks,
      });
      rows += 1;
    }
  } else {
    const media = await graphGet<{ data?: IgMedia[] }>(
      `/${account.externalId}/media`,
      token,
      {
        fields: "id,caption,timestamp,permalink,like_count,comments_count,media_type",
        limit: String(POSTS_PER_SYNC),
      },
    );
    for (const item of media.data ?? []) {
      let reach: number | null = null;
      let impressions: number | null = null;
      let saves = 0;
      let shares = 0;
      let videoViews: number | null = null;
      for (const [metric, assign] of [
        ["reach", (v: number | null) => (reach = v)],
        ["impressions", (v: number | null) => (impressions = v)],
        ["saved", (v: number | null) => (saves = v ?? 0)],
        ["shares", (v: number | null) => (shares = v ?? 0)],
        ["video_views", (v: number | null) => (videoViews = v)],
      ] as Array<[string, (v: number | null) => void]>) {
        try {
          assign(await fetchPostMetric(`/${item.id}/insights`, token, metric));
        } catch {
          assign(null);
        }
      }
      await upsertPostInsight(account, item.id, {
        title: item.caption?.slice(0, 280) ?? null,
        permalink: item.permalink ?? null,
        publishedAt: item.timestamp ? new Date(item.timestamp) : null,
        reach,
        impressions,
        reactions: item.like_count ?? 0,
        comments: item.comments_count ?? 0,
        shares,
        saves,
        videoViews,
        clicks: null,
      });
      rows += 1;
    }
  }
  if (rows === 0) warnings.push(`${account.name}: no recent posts found for post insights.`);
  return rows;
}

/** Sync account-daily + post insights for one connected account. */
export async function syncAccountInsights(
  account: SocialAccount,
  timeZone: string,
): Promise<InsightsSyncResult> {
  const base: InsightsSyncResult = {
    ok: false,
    accountId: account.id,
    accountName: account.name,
    dailyRows: 0,
    postRows: 0,
    warnings: [],
  };
  try {
    const token = accountToken(account);
    base.dailyRows = await syncAccountDaily(account, token, timeZone, base.warnings);
    try {
      base.postRows = await syncPostInsights(account, token, base.warnings);
    } catch (error) {
      // Post insights failing must not lose the daily rows already synced.
      base.warnings.push(
        `${account.name}: post insights failed (${error instanceof Error ? error.message : "error"}).`,
      );
    }
    base.ok = base.dailyRows > 0 || base.postRows > 0;
    if (!base.ok && base.warnings.length === 0) {
      base.error = "No insights returned. The account may need reconnecting for insights permissions.";
    }
    await prisma.socialAccount.update({
      where: { id: account.id },
      data: { lastSyncedAt: new Date() },
    });
    return base;
  } catch (error) {
    return {
      ...base,
      error: error instanceof Error ? error.message : "Insights sync failed unexpectedly.",
    };
  }
}
