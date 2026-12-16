"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  MANAGER_ROLES,
  OWNER_ADMIN_ROLES,
  getClientForUser,
  requireUser,
  requireWorkspaceMember,
} from "@/lib/tenant";
import {
  adAccountVisibleToClient,
  adAccountsForClientWhere,
  budgetConfirmationMatches,
  buildTargetingSpec,
  formatBDT,
  maxSpendMinor,
  optimizationGoalForObjective,
  parseBDTToMinor,
  validateBoostInput,
  type AdInterest,
  type AdObjective,
} from "@/lib/ads";
import {
  AdsApiError,
  createPausedBoost,
  discoverAdAccounts,
  resolveAdAccountToken,
  setCampaignDelivery,
  syncAdInsights,
} from "@/lib/meta-ads";
import { decryptToken } from "@/lib/crypto";

/**
 * Ads actions (M8) — SAFETY-FIRST.
 *
 * - Create (manager+): validates against the workspace daily cap,
 *   creates campaign/ad set/ad on Meta ALL PAUSED. Nothing spends.
 * - Activate (owner/admin ONLY): requires typing the exact daily
 *   budget as confirmation, re-checks the cap at activation time,
 *   and is the single code path that can make anything ACTIVE.
 *   There is no auto-activation anywhere.
 * - Pause (manager+): always allowed to stop spend quickly.
 * - Budget cap edit (owner ONLY), ad-account assign/sync and
 *   insights sync (manager+).
 * Every mutation writes a JobLog audit entry. Tenant isolation via
 * getClientForUser / workspace-scoped lookups + role gates.
 */

function backTo(path: string, params: Record<string, string>): never {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  redirect(`${path}?${search.toString()}`);
}

function returnPath(formData: FormData): string {
  const wanted = String(formData.get("returnTo") ?? "");
  return wanted === "/dashboard/accounts" ? wanted : "/dashboard/ads";
}

async function audit(
  type: string,
  refId: string,
  status: string,
  message: string,
  metadata: Prisma.InputJsonValue,
) {
  await prisma.jobLog.create({ data: { type, refId, status, message, metadata } });
}

async function loadClient(formData: FormData) {
  const user = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  const client = await getClientForUser(user.id, clientId);
  if (!client) throw new Error("Client not found in your workspaces.");
  return { user, client };
}

async function loadCampaign(userId: string, campaignId: string) {
  return prisma.adCampaign.findFirst({
    where: {
      id: campaignId,
      workspace: { members: { some: { userId } } },
    },
    include: {
      adAccount: { include: { socialAccount: true } },
      adSets: { include: { ads: true } },
      workspace: { select: { id: true, maxDailyAdBudgetMinor: true } },
    },
  });
}

function parseInterests(raw: string): AdInterest[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [id, ...rest] = part.split(":");
      return { id: (id ?? "").trim(), name: rest.join(":").trim() };
    });
}

/** Create a boost for a published post — always PAUSED on Meta. */
export async function createBoostAction(formData: FormData) {
  const { user, client } = await loadClient(formData);
  await requireWorkspaceMember(user.id, client.workspaceId, MANAGER_ROLES);

  const destinationId = String(formData.get("destinationId") ?? "");
  const adAccountId = String(formData.get("adAccountId") ?? "");
  const objective = String(formData.get("objective") ?? "OUTCOME_ENGAGEMENT");
  const dailyBudgetMinor = parseBDTToMinor(String(formData.get("dailyBudget") ?? ""));
  const durationDays = Number(formData.get("durationDays") ?? 0);
  const ageMin = Number(formData.get("ageMin") ?? 18);
  const ageMax = Number(formData.get("ageMax") ?? 65);
  const gender = String(formData.get("gender") ?? "all");
  const countries = String(formData.get("countries") ?? "BD")
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
  const interests = parseInterests(String(formData.get("interests") ?? ""));

  const [workspace, destination, adAccount] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: client.workspaceId },
      select: { maxDailyAdBudgetMinor: true },
    }),
    prisma.postDestination.findFirst({
      where: {
        id: destinationId,
        status: "published",
        externalPostId: { not: null },
        post: { workspaceId: client.workspaceId, clientId: client.id },
      },
      include: { post: { select: { title: true } }, socialAccount: true },
    }),
    prisma.adAccount.findFirst({
      where: { id: adAccountId, workspaceId: client.workspaceId },
      include: { socialAccount: true },
    }),
  ]);
  if (!workspace) throw new Error("Workspace not found.");
  if (!destination?.externalPostId) {
    backTo("/dashboard/ads", {
      error: "Choose a published post to boost (it must already be live on Facebook/Instagram).",
    });
  }
  if (!adAccount) {
    backTo("/dashboard/ads", { error: "Choose an ad account for this boost." });
  }
  if (!adAccountVisibleToClient(adAccount, client.id)) {
    backTo("/dashboard/ads", {
      error: `Ad account "${adAccount.name}" is not assigned to ${client.name} and is not shared. Assign it or turn on "Share with all brands" on the Accounts page first.`,
    });
  }
  if (dailyBudgetMinor === null) {
    backTo("/dashboard/ads", { error: "Enter a valid daily budget in BDT (e.g. 500)." });
  }

  const name =
    String(formData.get("name") ?? "").trim() ||
    `${client.name} boost — ${destination.post.title}`.slice(0, 100);
  const input = {
    name,
    objective,
    dailyBudgetMinor,
    durationDays,
    ageMin,
    ageMax,
    genders: gender === "male" ? [1] : gender === "female" ? [2] : [],
    countries,
    interests,
    specialAdCategories: [] as string[],
  };
  // Server-side cap enforcement — the UI limit is only a hint.
  const validation = validateBoostInput(input, workspace.maxDailyAdBudgetMinor);
  if (!validation.ok) {
    backTo("/dashboard/ads", { error: validation.errors.join(" ") });
  }

  const startAt = new Date();
  const endAt = new Date(startAt.getTime() + durationDays * 24 * 60 * 60 * 1000);
  const targeting = buildTargetingSpec(input);
  const optimizationGoal = optimizationGoalForObjective(objective as AdObjective);

  const campaign = await prisma.adCampaign.create({
    data: {
      workspaceId: client.workspaceId,
      clientId: client.id,
      adAccountId: adAccount.id,
      name,
      objective,
      status: "draft",
      specialAdCategories: [],
      adSets: {
        create: {
          name,
          dailyBudgetMinor,
          startAt,
          endAt,
          targeting: targeting as Prisma.InputJsonValue,
          optimizationGoal,
          billingEvent: "IMPRESSIONS",
          status: "draft",
          ads: {
            create: {
              name,
              postDestinationId: destination.id,
              creativeSpec: {
                object_story_id: destination.externalPostId,
                platform: destination.socialAccount.platform,
              } as Prisma.InputJsonValue,
              status: "draft",
            },
          },
        },
      },
    },
    include: { adSets: { include: { ads: true } } },
  });
  const adSet = campaign.adSets[0];
  const ad = adSet.ads[0];

  let token: string;
  try {
    token = resolveAdAccountToken(adAccount);
  } catch (error) {
    const message =
      error instanceof AdsApiError ? error.message : "No usable ad account token.";
    await prisma.adCampaign.update({
      where: { id: campaign.id },
      data: { status: "failed", error: message },
    });
    await audit("ads_create_paused", campaign.id, "failed", message, {
      workspaceId: client.workspaceId,
      clientId: client.id,
      dailyBudgetMinor,
    });
    backTo("/dashboard/ads", { error: message });
  }

  const result = await createPausedBoost({
    accessToken: token,
    adAccount,
    campaignId: campaign.id,
    adSetId: adSet.id,
    adId: ad.id,
    name,
    objective: objective as AdObjective,
    specialAdCategories: [],
    dailyBudgetMinor,
    startAt,
    endAt,
    targeting,
    optimizationGoal,
    objectStoryId: destination.externalPostId,
  });

  await audit(
    "ads_create_paused",
    campaign.id,
    result.ok ? "paused" : "failed",
    result.ok
      ? `Boost created PAUSED for ${client.name}: ${formatBDT(dailyBudgetMinor)}/day × ${durationDays} day(s), max spend ${formatBDT(maxSpendMinor(dailyBudgetMinor, durationDays))}. Nothing is spending until an owner/admin activates it.`
      : `Boost creation failed for ${client.name} (partial entities paused): ${result.error}`,
    {
      workspaceId: client.workspaceId,
      clientId: client.id,
      adAccountId: adAccount.id,
      providerCampaignId: result.providerCampaignId ?? null,
      providerAdSetId: result.providerAdSetId ?? null,
      providerAdId: result.providerAdId ?? null,
      dailyBudgetMinor,
      durationDays,
      maxSpendMinor: maxSpendMinor(dailyBudgetMinor, durationDays),
      capMinor: workspace.maxDailyAdBudgetMinor,
      createdById: user.id,
    },
  );
  revalidatePath("/dashboard/ads");

  if (!result.ok) {
    backTo("/dashboard/ads", {
      error: `Campaign creation failed (anything created was left PAUSED): ${result.error}`,
    });
  }
  backTo("/dashboard/ads", {
    msg: `Boost created PAUSED on Meta — ${formatBDT(dailyBudgetMinor)}/day for ${durationDays} day(s), max spend ${formatBDT(maxSpendMinor(dailyBudgetMinor, durationDays))}. It will not spend anything until an owner/admin activates it below.`,
  });
}

/**
 * Activate a paused campaign. Owner/admin only, exact daily-budget
 * confirmation required, cap re-checked now (not just at creation).
 */
export async function activateCampaignAction(formData: FormData) {
  const user = await requireUser();
  const campaignId = String(formData.get("campaignId") ?? "");
  const campaign = await loadCampaign(user.id, campaignId);
  if (!campaign) throw new Error("Campaign not found in your workspaces.");
  await requireWorkspaceMember(user.id, campaign.workspaceId, OWNER_ADMIN_ROLES);

  if (campaign.status !== "paused" || !campaign.providerCampaignId) {
    backTo("/dashboard/ads", {
      error: `Only a PAUSED campaign can be activated (this one is ${campaign.status}).`,
    });
  }
  const dailyBudgetMinor = campaign.adSets.reduce(
    (sum, adSet) => sum + adSet.dailyBudgetMinor,
    0,
  );
  const typed = String(formData.get("confirmBudget") ?? "");
  if (!budgetConfirmationMatches(typed, dailyBudgetMinor)) {
    backTo("/dashboard/ads", {
      error: `Activation cancelled: type the exact daily budget (${formatBDT(dailyBudgetMinor)}) to confirm. Nothing was activated.`,
    });
  }
  if (dailyBudgetMinor > campaign.workspace.maxDailyAdBudgetMinor) {
    backTo("/dashboard/ads", {
      error: `Activation blocked: daily budget ${formatBDT(dailyBudgetMinor)} exceeds the workspace cap of ${formatBDT(campaign.workspace.maxDailyAdBudgetMinor)}/day. Only the owner can raise the cap.`,
    });
  }
  const now = new Date();
  if (campaign.adSets.every((adSet) => adSet.endAt && adSet.endAt <= now)) {
    backTo("/dashboard/ads", {
      error: "Activation blocked: this campaign's end date has already passed. Create a new boost instead.",
    });
  }

  let token: string;
  try {
    token = resolveAdAccountToken(campaign.adAccount);
  } catch (error) {
    backTo("/dashboard/ads", {
      error: error instanceof AdsApiError ? error.message : "No usable ad account token.",
    });
  }
  const result = await setCampaignDelivery({
    accessToken: token,
    campaignId: campaign.id,
    status: "ACTIVE",
  });
  await audit(
    "ads_activate",
    campaign.id,
    result.ok ? "active" : "failed",
    result.ok
      ? `Campaign "${campaign.name}" ACTIVATED by ${user.email ?? user.id} at ${formatBDT(dailyBudgetMinor)}/day (cap ${formatBDT(campaign.workspace.maxDailyAdBudgetMinor)}/day).`
      : `Activation of "${campaign.name}" failed; campaign left PAUSED: ${result.error}`,
    {
      workspaceId: campaign.workspaceId,
      clientId: campaign.clientId,
      dailyBudgetMinor,
      capMinor: campaign.workspace.maxDailyAdBudgetMinor,
      activatedById: user.id,
    },
  );
  revalidatePath("/dashboard/ads");
  if (!result.ok) backTo("/dashboard/ads", { error: result.error ?? "Activation failed." });
  backTo("/dashboard/ads", {
    msg: `Campaign "${campaign.name}" is now ACTIVE at ${formatBDT(dailyBudgetMinor)}/day. Pause it any time below.`,
  });
}

/** Pause a campaign (manager+ — stopping spend should be easy). */
export async function pauseCampaignAction(formData: FormData) {
  const user = await requireUser();
  const campaignId = String(formData.get("campaignId") ?? "");
  const campaign = await loadCampaign(user.id, campaignId);
  if (!campaign) throw new Error("Campaign not found in your workspaces.");
  await requireWorkspaceMember(user.id, campaign.workspaceId, MANAGER_ROLES);

  if (!campaign.providerCampaignId || campaign.status === "failed") {
    backTo("/dashboard/ads", { error: "This campaign has nothing live on Meta to pause." });
  }
  let token: string;
  try {
    token = resolveAdAccountToken(campaign.adAccount);
  } catch (error) {
    backTo("/dashboard/ads", {
      error: error instanceof AdsApiError ? error.message : "No usable ad account token.",
    });
  }
  const result = await setCampaignDelivery({
    accessToken: token,
    campaignId: campaign.id,
    status: "PAUSED",
  });
  await audit(
    "ads_pause",
    campaign.id,
    result.ok ? "paused" : "failed",
    result.ok
      ? `Campaign "${campaign.name}" paused by ${user.email ?? user.id}.`
      : `Pausing "${campaign.name}" failed: ${result.error}`,
    { workspaceId: campaign.workspaceId, clientId: campaign.clientId, pausedById: user.id },
  );
  revalidatePath("/dashboard/ads");
  if (!result.ok) backTo("/dashboard/ads", { error: result.error ?? "Pause failed." });
  backTo("/dashboard/ads", { msg: `Campaign "${campaign.name}" is PAUSED.` });
}

/** Owner-only: change the workspace daily ad budget cap. */
export async function updateBudgetCapAction(formData: FormData) {
  const { user, client } = await loadClient(formData);
  await requireWorkspaceMember(user.id, client.workspaceId, ["owner"]);

  const capMinor = parseBDTToMinor(String(formData.get("dailyCap") ?? ""));
  // Sanity ceiling (৳10,00,000/day) catches extra-zero typos; raise in
  // code deliberately if a workspace ever legitimately needs more.
  if (capMinor === null || capMinor <= 0 || capMinor > 100_000_000) {
    backTo("/dashboard/ads", {
      error: "Enter a valid daily cap in BDT (e.g. 5000), up to ৳10,00,000/day.",
    });
  }
  const before = await prisma.workspace.findUnique({
    where: { id: client.workspaceId },
    select: { maxDailyAdBudgetMinor: true },
  });
  await prisma.workspace.update({
    where: { id: client.workspaceId },
    data: { maxDailyAdBudgetMinor: capMinor },
  });
  await audit(
    "ads_budget_cap",
    client.workspaceId,
    "updated",
    `Workspace daily ad budget cap changed from ${formatBDT(before?.maxDailyAdBudgetMinor ?? 0)} to ${formatBDT(capMinor)} by owner ${user.email ?? user.id}.`,
    {
      workspaceId: client.workspaceId,
      oldCapMinor: before?.maxDailyAdBudgetMinor ?? null,
      newCapMinor: capMinor,
      changedById: user.id,
    },
  );
  revalidatePath("/dashboard/ads");
  backTo("/dashboard/ads", {
    msg: `Daily ad budget cap is now ${formatBDT(capMinor)}/day for this workspace.`,
  });
}

/** Discover/refresh ad accounts using connected accounts' tokens. */
export async function syncAdAccountsAction(formData: FormData) {
  const { user, client } = await loadClient(formData);
  await requireWorkspaceMember(user.id, client.workspaceId, MANAGER_ROLES);
  const path = returnPath(formData);

  const accounts = await prisma.socialAccount.findMany({
    where: {
      workspaceId: client.workspaceId,
      clientId: client.id,
      platform: "facebook",
      status: "connected",
      accessTokenEncrypted: { not: null },
    },
  });
  if (accounts.length === 0) {
    backTo(path, {
      error: "No connected Facebook Page for this client. Connect Meta from the Accounts page — ad accounts are discovered during connect.",
    });
  }
  let discovered = 0;
  const errors: string[] = [];
  for (const account of accounts) {
    const result = await discoverAdAccounts({
      accessToken: decryptToken(account.accessTokenEncrypted as string),
      workspaceId: client.workspaceId,
      defaultClientId: client.id,
      socialAccountId: account.id,
    });
    discovered += result.discovered;
    if (!result.ok && result.error) errors.push(`${account.name}: ${result.error}`);
  }
  await audit(
    "ads_account_sync",
    client.id,
    errors.length === 0 ? "synced" : "partial",
    `Ad account sync for ${client.name}: ${discovered} account(s) found, ${errors.length} error(s).`,
    { workspaceId: client.workspaceId, clientId: client.id, discovered, errors },
  );
  revalidatePath("/dashboard/ads");
  revalidatePath("/dashboard/accounts");
  if (discovered === 0 && errors.length > 0) {
    backTo(path, {
      error: `No ad accounts discovered. Ad-account discovery runs best during Connect Meta (it needs the user token) — reconnect from the Accounts page after granting ads permissions. Detail: ${errors.join(" · ")}`,
    });
  }
  backTo(path, {
    msg: `Found ${discovered} ad account(s). Assign each to a client below before boosting.`,
  });
}

/** Assign an ad account to a client (or unassign). Manager+. */
export async function assignAdAccountAction(formData: FormData) {
  const { user, client } = await loadClient(formData);
  await requireWorkspaceMember(user.id, client.workspaceId, MANAGER_ROLES);
  const path = returnPath(formData);

  const adAccountId = String(formData.get("adAccountId") ?? "");
  const targetClientId = String(formData.get("targetClientId") ?? "");
  const adAccount = await prisma.adAccount.findFirst({
    where: { id: adAccountId, workspaceId: client.workspaceId },
  });
  if (!adAccount) backTo(path, { error: "Ad account not found in this workspace." });

  let assignedName = "unassigned";
  if (targetClientId) {
    const target = await prisma.client.findFirst({
      where: { id: targetClientId, workspaceId: client.workspaceId },
      select: { id: true, name: true },
    });
    if (!target) backTo(path, { error: "Target client not found in this workspace." });
    assignedName = target.name;
  }
  await prisma.adAccount.update({
    where: { id: adAccount.id },
    data: { clientId: targetClientId || null },
  });
  await audit(
    "ads_account_assign",
    adAccount.id,
    "assigned",
    `Ad account "${adAccount.name}" assigned to ${assignedName} by ${user.email ?? user.id}.`,
    { workspaceId: client.workspaceId, targetClientId: targetClientId || null },
  );
  revalidatePath("/dashboard/ads");
  revalidatePath("/dashboard/accounts");
  backTo(path, { msg: `Ad account "${adAccount.name}" is now ${assignedName}.` });
}

/**
 * Toggle "Share with all brands" on an ad account (manager+).
 * A shared ad account (one card) can boost posts for every
 * brand/client in the workspace. Campaigns still start PAUSED.
 */
export async function toggleSharedAdAccountAction(formData: FormData) {
  const { user, client } = await loadClient(formData);
  await requireWorkspaceMember(user.id, client.workspaceId, MANAGER_ROLES);
  const path = returnPath(formData);

  const adAccountId = String(formData.get("adAccountId") ?? "");
  const adAccount = await prisma.adAccount.findFirst({
    where: { id: adAccountId, workspaceId: client.workspaceId },
  });
  if (!adAccount) backTo(path, { error: "Ad account not found in this workspace." });

  const shared = !adAccount.shared;
  await prisma.adAccount.update({
    where: { id: adAccount.id },
    data: { shared },
  });
  await audit(
    "ads_account_share_toggle",
    adAccount.id,
    shared ? "shared" : "unshared",
    `Ad account "${adAccount.name}" ${shared ? "shared with all brands" : "no longer shared with all brands"} by ${user.email ?? user.id}.`,
    { workspaceId: client.workspaceId, shared },
  );
  revalidatePath("/dashboard/ads");
  revalidatePath("/dashboard/accounts");
  backTo(path, {
    msg: shared
      ? `Ad account "${adAccount.name}" is now shared — every brand can boost with it (campaigns still start PAUSED).`
      : `Ad account "${adAccount.name}" is no longer shared with all brands.`,
  });
}

/** Sync campaign spend/results snapshots for the client's ad accounts. */
export async function syncAdInsightsAction(formData: FormData) {
  const { user, client } = await loadClient(formData);
  await requireWorkspaceMember(user.id, client.workspaceId, MANAGER_ROLES);

  // Assigned to this client OR shared with all brands (one card).
  const adAccounts = await prisma.adAccount.findMany({
    where: adAccountsForClientWhere(client.workspaceId, client.id),
    include: { socialAccount: true },
  });
  if (adAccounts.length === 0) {
    backTo("/dashboard/ads", {
      error: "No ad account assigned to this client or shared with all brands yet. Sync ad accounts, then assign/share one.",
    });
  }
  let rows = 0;
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const adAccount of adAccounts) {
    try {
      const result = await syncAdInsights({
        accessToken: resolveAdAccountToken(adAccount),
        adAccount,
      });
      rows += result.rows;
      warnings.push(...result.warnings);
      if (!result.ok && result.error) errors.push(`${adAccount.name}: ${result.error}`);
    } catch (error) {
      errors.push(
        `${adAccount.name}: ${error instanceof AdsApiError ? error.message : "sync failed"}`,
      );
    }
  }
  await audit(
    "ads_insights_sync",
    client.id,
    errors.length === 0 ? "synced" : "partial",
    `Ad insights sync for ${client.name}: ${rows} daily row(s), ${errors.length} error(s).`,
    { workspaceId: client.workspaceId, clientId: client.id, rows, errors, warnings },
  );
  revalidatePath("/dashboard/ads");
  if (errors.length > 0) {
    backTo("/dashboard/ads", {
      msg: rows > 0 ? `Synced ${rows} daily insight row(s).` : "",
      error: `Insights sync problems: ${errors.join(" · ")}`,
    });
  }
  backTo("/dashboard/ads", {
    msg:
      warnings.length > 0
        ? `Synced ${rows} daily insight row(s). ${warnings.join(" ")}`
        : `Synced ${rows} daily insight row(s) (last 28 days).`,
  });
}
