import "server-only";
import type { AdAccount, SocialAccount } from "@prisma/client";
import { prisma } from "@/lib/db";
import { decryptToken } from "@/lib/crypto";
import { META_GRAPH_VERSION } from "@/lib/providers/meta";
import {
  assertPausedPayload,
  buildAdPayload,
  buildAdSetPayload,
  buildCampaignPayload,
  buildCreativePayload,
  type AdObjective,
} from "@/lib/ads";

/**
 * Meta Marketing API (M8), server-only.
 *
 * SAFETY MODEL:
 * - createPausedBoost() creates campaign -> ad set -> creative -> ad,
 *   every entity with status=PAUSED (payloads built in src/lib/ads.ts,
 *   re-asserted here immediately before each HTTP request). There is
 *   deliberately NO parameter anywhere in this module that creates
 *   anything ACTIVE, and no code path auto-activates.
 * - Activation is only setCampaignDelivery(..., "ACTIVE"), called
 *   solely from the owner/admin action after budget confirmation and
 *   cap re-check. If activation partially fails, everything is
 *   paused again (rollback) before returning the error.
 * - Partial create failure: provider ids created so far are recorded
 *   on the local rows, the campaign is marked failed with the note,
 *   and a best-effort PAUSED is posted to anything created (they were
 *   already PAUSED — belt and braces, spend stays impossible).
 *
 * Tokens: decrypted from the ad account's linked SocialAccount.
 * Ad-account discovery needs the *user* token, which M2 deliberately
 * does not store — so discovery runs during the OAuth callback while
 * the long-lived user token is in hand, and "Sync ad accounts" later
 * re-attempts with the stored token (reconnecting re-runs discovery).
 * Permissions: ads_read + ads_management (added to META_SCOPES in
 * M8 — reconnect required; public SaaS use needs Meta App Review).
 */

const GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;

export class AdsApiError extends Error {
  readonly code: number | null;
  constructor(message: string, code: number | null) {
    super(message);
    this.name = "AdsApiError";
    this.code = code;
  }
}

interface GraphErrorBody {
  error?: { message?: string; code?: number; error_user_msg?: string };
}

function withGuidance(message: string, code: number | null): string {
  if (code === 190) {
    return `${message} The access token is invalid or expired — reconnect the account from the Accounts page.`;
  }
  if (code === 200 || code === 10 || code === 100 || code === 2635) {
    return `${message} This usually means the account was connected before ads permissions (ads_read/ads_management) were added, the user lacks an ads role on this ad account, or the app still needs Meta App Review for ads — reconnect from the Accounts page and check the ad account role in Business Settings.`;
  }
  return message;
}

async function graphRequest<T>(
  method: "GET" | "POST",
  path: string,
  accessToken: string,
  params: Record<string, string> = {},
): Promise<T> {
  let response: Response;
  try {
    if (method === "GET") {
      const url = new URL(`${GRAPH_BASE}${path}`);
      for (const [key, value] of Object.entries({ ...params, access_token: accessToken })) {
        url.searchParams.set(key, value);
      }
      response = await fetch(url, { cache: "no-store" });
    } else {
      response = await fetch(`${GRAPH_BASE}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ...params, access_token: accessToken }).toString(),
        cache: "no-store",
      });
    }
  } catch {
    throw new AdsApiError("Could not reach Meta Graph API. Please try again.", null);
  }
  const body = (await response.json().catch(() => ({}))) as T & GraphErrorBody;
  if (!response.ok || body.error) {
    const code = body.error?.code ?? null;
    // Never include tokens/params — only Meta's message + code.
    const message =
      body.error?.error_user_msg ??
      body.error?.message ??
      `Meta Marketing API error (HTTP ${response.status}).`;
    throw new AdsApiError(withGuidance(message, code), code);
  }
  return body;
}

/** Decrypt the token that authorizes Marketing API calls for this ad account. */
export function resolveAdAccountToken(
  adAccount: AdAccount & { socialAccount: SocialAccount | null },
): string {
  const linked = adAccount.socialAccount;
  if (!linked?.accessTokenEncrypted) {
    throw new AdsApiError(
      `Ad account "${adAccount.name}" has no linked connected account with a stored token. Reconnect Meta from the Accounts page (this also re-discovers ad accounts).`,
      null,
    );
  }
  return decryptToken(linked.accessTokenEncrypted);
}

/* ------------------------------------------------------------------ */
/* Ad account discovery                                                */
/* ------------------------------------------------------------------ */

interface AdAccountsResponse {
  data?: Array<{
    id: string; // "act_<id>"
    name?: string;
    currency?: string;
    timezone_name?: string;
    account_status?: number;
  }>;
  paging?: { next?: string };
}

export interface DiscoverResult {
  ok: boolean;
  discovered: number;
  error?: string;
}

/**
 * Discover ad accounts visible to a token and upsert them under the
 * workspace. Existing client assignments are preserved; newly found
 * accounts default to the client being connected (reassignable on
 * the Accounts page).
 */
export async function discoverAdAccounts(input: {
  accessToken: string;
  workspaceId: string;
  defaultClientId: string | null;
  socialAccountId: string | null;
}): Promise<DiscoverResult> {
  try {
    let discovered = 0;
    let path: string | null = "/me/adaccounts";
    let params: Record<string, string> = {
      fields: "id,name,currency,timezone_name,account_status",
      limit: "100",
    };
    while (path) {
      const page: AdAccountsResponse = await graphRequest<AdAccountsResponse>(
        "GET",
        path,
        input.accessToken,
        params,
      );
      for (const row of page.data ?? []) {
        const providerAccountId = row.id.replace(/^act_/, "");
        const data = {
          name: row.name ?? `Ad account ${providerAccountId}`,
          currency: row.currency ?? "BDT",
          timezoneName: row.timezone_name ?? null,
          accountStatus: row.account_status ?? null,
          ...(input.socialAccountId
            ? { socialAccountId: input.socialAccountId }
            : {}),
        };
        await prisma.adAccount.upsert({
          where: {
            workspaceId_providerAccountId: {
              workspaceId: input.workspaceId,
              providerAccountId,
            },
          },
          create: {
            workspaceId: input.workspaceId,
            providerAccountId,
            clientId: input.defaultClientId,
            socialAccountId: input.socialAccountId,
            ...data,
          },
          // clientId deliberately not updated: keep human assignment.
          update: data,
        });
        discovered += 1;
      }
      const next = page.paging?.next;
      if (!next) break;
      const nextUrl = new URL(next);
      path = nextUrl.pathname.replace(`/${META_GRAPH_VERSION}`, "");
      params = Object.fromEntries(nextUrl.searchParams.entries());
      delete params.access_token; // graphRequest re-adds the current token
    }
    return { ok: true, discovered };
  } catch (error) {
    return {
      ok: false,
      discovered: 0,
      error:
        error instanceof AdsApiError
          ? error.message
          : "Ad account discovery failed unexpectedly.",
    };
  }
}

/* ------------------------------------------------------------------ */
/* Create boost (all PAUSED)                                           */
/* ------------------------------------------------------------------ */

export interface CreateBoostResult {
  ok: boolean;
  providerCampaignId?: string;
  providerAdSetId?: string;
  providerCreativeId?: string;
  providerAdId?: string;
  error?: string;
}

/**
 * Create campaign -> ad set -> creative -> ad on Meta, ALL PAUSED,
 * updating the pre-created local rows (campaign/adSet/ad) with
 * provider ids as each step lands. On any failure the campaign is
 * marked failed with the reason and anything already created is
 * explicitly paused again — a partial boost can never spend.
 */
export async function createPausedBoost(input: {
  accessToken: string;
  adAccount: AdAccount;
  campaignId: string; // local AdCampaign id
  adSetId: string; // local AdSet id
  adId: string; // local Ad id
  name: string;
  objective: AdObjective;
  specialAdCategories: string[];
  dailyBudgetMinor: number;
  startAt: Date;
  endAt: Date;
  targeting: Record<string, unknown>;
  optimizationGoal: string;
  objectStoryId: string; // published post id being boosted
}): Promise<CreateBoostResult> {
  const act = `act_${input.adAccount.providerAccountId}`;
  const created: CreateBoostResult = { ok: false };
  try {
    // 1) Campaign — PAUSED
    const campaignPayload = buildCampaignPayload({
      name: input.name,
      objective: input.objective,
      specialAdCategories: input.specialAdCategories,
    });
    assertPausedPayload(campaignPayload);
    const campaign = await graphRequest<{ id: string }>(
      "POST",
      `/${act}/campaigns`,
      input.accessToken,
      campaignPayload,
    );
    created.providerCampaignId = campaign.id;
    await prisma.adCampaign.update({
      where: { id: input.campaignId },
      data: { providerCampaignId: campaign.id, status: "paused" },
    });

    // 2) Ad set — PAUSED, budget in minor units
    const adSetPayload = buildAdSetPayload({
      name: input.name,
      providerCampaignId: campaign.id,
      dailyBudgetMinor: input.dailyBudgetMinor,
      startAt: input.startAt,
      endAt: input.endAt,
      targeting: input.targeting,
      optimizationGoal: input.optimizationGoal,
    });
    assertPausedPayload(adSetPayload);
    const adSet = await graphRequest<{ id: string }>(
      "POST",
      `/${act}/adsets`,
      input.accessToken,
      adSetPayload,
    );
    created.providerAdSetId = adSet.id;
    await prisma.adSet.update({
      where: { id: input.adSetId },
      data: { providerAdSetId: adSet.id, status: "paused" },
    });

    // 3) Creative from the existing published post (no status field)
    const creative = await graphRequest<{ id: string }>(
      "POST",
      `/${act}/adcreatives`,
      input.accessToken,
      buildCreativePayload({ name: input.name, objectStoryId: input.objectStoryId }),
    );
    created.providerCreativeId = creative.id;
    await prisma.ad.update({
      where: { id: input.adId },
      data: { providerCreativeId: creative.id },
    });

    // 4) Ad — PAUSED
    const adPayload = buildAdPayload({
      name: input.name,
      providerAdSetId: adSet.id,
      providerCreativeId: creative.id,
    });
    assertPausedPayload(adPayload);
    const ad = await graphRequest<{ id: string }>(
      "POST",
      `/${act}/ads`,
      input.accessToken,
      adPayload,
    );
    created.providerAdId = ad.id;
    await prisma.ad.update({
      where: { id: input.adId },
      data: { providerAdId: ad.id, status: "paused" },
    });

    return { ...created, ok: true };
  } catch (error) {
    const message =
      error instanceof AdsApiError
        ? error.message
        : "Creating the paused campaign failed unexpectedly.";
    // Belt and braces: explicitly pause anything that was created
    // (it was created PAUSED, but never trust a partial sequence).
    for (const providerId of [
      created.providerAdId,
      created.providerAdSetId,
      created.providerCampaignId,
    ]) {
      if (!providerId) continue;
      await graphRequest("POST", `/${providerId}`, input.accessToken, {
        status: "PAUSED",
      }).catch(() => undefined);
    }
    await prisma.adCampaign
      .update({
        where: { id: input.campaignId },
        data: { status: "failed", error: message },
      })
      .catch(() => undefined);
    return { ...created, ok: false, error: message };
  }
}

/* ------------------------------------------------------------------ */
/* Activate / pause                                                    */
/* ------------------------------------------------------------------ */

export interface DeliveryResult {
  ok: boolean;
  error?: string;
}

/**
 * Set delivery status for campaign + ad sets + ads. This is the ONLY
 * function that can send ACTIVE, and it is only called from the
 * owner/admin activation action (budget confirmation + cap re-check
 * happen there) or the pause action. Partial activation rolls back
 * to PAUSED everywhere before returning the error.
 */
export async function setCampaignDelivery(input: {
  accessToken: string;
  campaignId: string; // local id
  status: "ACTIVE" | "PAUSED";
}): Promise<DeliveryResult> {
  const campaign = await prisma.adCampaign.findUnique({
    where: { id: input.campaignId },
    include: { adSets: { include: { ads: true } } },
  });
  if (!campaign?.providerCampaignId) {
    return { ok: false, error: "Campaign has no Meta campaign id yet." };
  }
  const providerIds = [
    campaign.providerCampaignId,
    ...campaign.adSets.flatMap((adSet) => [
      ...(adSet.providerAdSetId ? [adSet.providerAdSetId] : []),
      ...adSet.ads.flatMap((ad) => (ad.providerAdId ? [ad.providerAdId] : [])),
    ]),
  ];

  try {
    for (const providerId of providerIds) {
      await graphRequest("POST", `/${providerId}`, input.accessToken, {
        status: input.status,
      });
    }
  } catch (error) {
    const message =
      error instanceof AdsApiError
        ? error.message
        : "Updating campaign delivery failed unexpectedly.";
    if (input.status === "ACTIVE") {
      // Roll back: a half-activated campaign must end up fully paused.
      for (const providerId of providerIds) {
        await graphRequest("POST", `/${providerId}`, input.accessToken, {
          status: "PAUSED",
        }).catch(() => undefined);
      }
      await updateLocalDeliveryStatus(input.campaignId, "paused").catch(
        () => undefined,
      );
      return {
        ok: false,
        error: `Activation failed and everything was paused again: ${message}`,
      };
    }
    return { ok: false, error: message };
  }

  await updateLocalDeliveryStatus(
    input.campaignId,
    input.status === "ACTIVE" ? "active" : "paused",
  );
  return { ok: true };
}

async function updateLocalDeliveryStatus(
  campaignId: string,
  status: "active" | "paused",
) {
  const campaign = await prisma.adCampaign.findUnique({
    where: { id: campaignId },
    include: { adSets: { select: { id: true } } },
  });
  if (!campaign) return;
  await prisma.$transaction([
    prisma.adCampaign.update({
      where: { id: campaignId },
      data: { status, error: null },
    }),
    prisma.adSet.updateMany({
      where: { campaignId },
      data: { status },
    }),
    prisma.ad.updateMany({
      where: { adSetId: { in: campaign.adSets.map((s) => s.id) } },
      data: { status },
    }),
  ]);
}

/* ------------------------------------------------------------------ */
/* Insights sync                                                       */
/* ------------------------------------------------------------------ */

export interface AdInsightsSyncResult {
  ok: boolean;
  rows: number;
  warnings: string[];
  error?: string;
}

interface AdInsightsResponse {
  data?: Array<{
    campaign_id?: string;
    date_start?: string;
    spend?: string; // major units, e.g. "123.45"
    impressions?: string;
    clicks?: string;
    actions?: Array<{ action_type?: string; value?: string }>;
  }>;
  paging?: { next?: string };
}

// Action types counted as "results" (first matching family present).
const RESULT_ACTION_TYPES = [
  "post_engagement",
  "link_click",
  "lead",
  "offsite_conversion.fb_pixel_lead",
  "purchase",
  "offsite_conversion.fb_pixel_purchase",
  "onsite_conversion.messaging_conversation_started_7d",
];

/**
 * Sync last-28-days campaign insights (daily) for one ad account into
 * AdInsightSnapshot rows for campaigns we created. Campaigns Meta
 * returns that we don't know locally are skipped with a warning.
 */
export async function syncAdInsights(input: {
  accessToken: string;
  adAccount: AdAccount;
}): Promise<AdInsightsSyncResult> {
  const warnings: string[] = [];
  try {
    const localCampaigns = await prisma.adCampaign.findMany({
      where: {
        adAccountId: input.adAccount.id,
        providerCampaignId: { not: null },
      },
      select: { id: true, providerCampaignId: true },
    });
    const byProviderId = new Map(
      localCampaigns.map((c) => [c.providerCampaignId as string, c.id]),
    );
    if (byProviderId.size === 0) {
      return {
        ok: true,
        rows: 0,
        warnings: ["No campaigns created from SocialsHub on this ad account yet."],
      };
    }

    let rows = 0;
    let path: string | null = `/act_${input.adAccount.providerAccountId}/insights`;
    let params: Record<string, string> = {
      level: "campaign",
      time_increment: "1",
      date_preset: "last_28d",
      fields: "campaign_id,spend,impressions,clicks,actions",
      limit: "500",
    };
    while (path) {
      const page: AdInsightsResponse = await graphRequest<AdInsightsResponse>(
        "GET",
        path,
        input.accessToken,
        params,
      );
      for (const row of page.data ?? []) {
        const campaignId = row.campaign_id
          ? byProviderId.get(row.campaign_id)
          : undefined;
        if (!campaignId || !row.date_start) continue;
        const date = new Date(`${row.date_start}T00:00:00.000Z`);
        if (Number.isNaN(date.getTime())) continue;
        const results = (row.actions ?? [])
          .filter((a) => a.action_type && RESULT_ACTION_TYPES.includes(a.action_type))
          .reduce((sum, a) => sum + (Number(a.value) || 0), 0);
        const data = {
          spendMinor: Math.round((Number(row.spend) || 0) * 100),
          impressions: Number(row.impressions) || 0,
          clicks: Number(row.clicks) || 0,
          results: Math.round(results),
        };
        await prisma.adInsightSnapshot.upsert({
          where: { campaignId_date: { campaignId, date } },
          create: { campaignId, date, ...data },
          update: data,
        });
        rows += 1;
      }
      const next = page.paging?.next;
      if (!next) break;
      const nextUrl = new URL(next);
      path = nextUrl.pathname.replace(`/${META_GRAPH_VERSION}`, "");
      params = Object.fromEntries(nextUrl.searchParams.entries());
      delete params.access_token;
    }
    return { ok: true, rows, warnings };
  } catch (error) {
    return {
      ok: false,
      rows: 0,
      warnings,
      error:
        error instanceof AdsApiError
          ? error.message
          : "Ad insights sync failed unexpectedly.",
    };
  }
}
