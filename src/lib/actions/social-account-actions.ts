"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import {
  deleteConfirmationMatches,
  deleteDecision,
  validateAssignments,
  type PendingAccount,
} from "@/lib/account-manager";
import { prisma } from "@/lib/db";
import { subscribePageWebhooksBestEffort } from "@/lib/meta-webhook-subscribe";
import { MANAGER_ROLES, requireUser, requireWorkspaceMember } from "@/lib/tenant";
import { checkWorkspaceLimit } from "@/lib/usage";

/**
 * Account-manager actions: disconnect, permanent delete (history-guarded),
 * move between clients, confirming/cancelling the post-discovery
 * assignment picker, and enabling comment webhooks for a Page. Every
 * action re-checks membership + manager role server-side and writes a
 * JobLog audit entry. Disconnect/delete only affect SocialsHub's stored
 * connection and token; the one Meta call made here is subscribing a
 * Page to this app's webhooks (POST /{page-id}/subscribed_apps), without
 * which Meta never delivers that Page's comment events.
 */

function back(params: Record<string, string>): never {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  redirect(`/dashboard/accounts?${search.toString()}`);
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

/** Load an account only if the user is a manager of its workspace. */
async function loadManagedAccount(userId: string, accountId: string) {
  const account = await prisma.socialAccount.findFirst({
    where: {
      id: accountId,
      workspace: { members: { some: { userId } } },
    },
    include: { client: { select: { id: true, name: true } } },
  });
  if (!account) back({ error: "Account not found in your workspaces." });
  await requireWorkspaceMember(userId, account.workspaceId, MANAGER_ROLES);
  return account;
}

/**
 * Enable comment webhooks for an already-connected Facebook Page
 * (Pages connected before auto-subscribe existed, or a retry after a
 * failed auto-subscribe). Instagram has no per-account equivalent call
 * with the stored token — its `comments` field is subscribed at app
 * level in the Meta app dashboard — so this is Facebook-only.
 */
export async function enableCommentWebhooks(formData: FormData) {
  const user = await requireUser();
  const account = await loadManagedAccount(
    user.id,
    String(formData.get("accountId") ?? ""),
  );
  if (account.platform !== "facebook") {
    back({
      error:
        "Instagram comment webhooks are enabled at app level (Instagram `comments` field in the Meta app dashboard) — there is no per-account switch. Facebook Pages use this button.",
    });
  }
  if (account.status === "disconnected" || !account.accessTokenEncrypted) {
    back({
      error: `"${account.name}" is disconnected — Reconnect it first, then enable comment webhooks.`,
    });
  }

  const result = await subscribePageWebhooksBestEffort(account);
  revalidatePath("/dashboard/accounts");
  if (result.ok) {
    back({
      msg: `Comment webhooks enabled for "${account.name}" — Meta will now deliver its Page comment events to SocialsHub (once the app-level Page feed field is subscribed in the Meta app dashboard).`,
    });
  }
  back({
    error: `Could not enable comment webhooks for "${account.name}": ${result.error} If this mentions a missing permission, Reconnect the Page to grant it, then try again.`,
  });
}

/** Disconnect: token removed, history kept, row stays for reconnect. */
export async function disconnectSocialAccount(formData: FormData) {
  const user = await requireUser();
  const account = await loadManagedAccount(
    user.id,
    String(formData.get("accountId") ?? ""),
  );

  await prisma.socialAccount.update({
    where: { id: account.id },
    data: {
      status: "disconnected",
      accessTokenEncrypted: null,
      refreshTokenEncrypted: null,
      tokenExpiresAt: null,
    },
  });
  await audit(
    "social_account_disconnect",
    account.id,
    "disconnected",
    `Disconnected ${account.platform} account "${account.name}" (${account.client.name}) by ${user.email ?? user.id}. Token removed; nothing changed on Meta.`,
    { workspaceId: account.workspaceId, clientId: account.clientId },
  );

  revalidatePath("/dashboard/accounts");
  back({
    msg: `"${account.name}" disconnected and its token removed. The Page/account itself is untouched on Meta — use Reconnect any time.`,
  });
}

/**
 * Permanent delete from SocialsHub. Requires typing the account name.
 * Blocked when the account has post/comment/insight history (those rows
 * cascade in the schema and would be erased) — Disconnect is the safe
 * alternative then. Never deletes anything on Meta.
 */
export async function deleteSocialAccount(formData: FormData) {
  const user = await requireUser();
  const account = await loadManagedAccount(
    user.id,
    String(formData.get("accountId") ?? ""),
  );

  const typed = String(formData.get("confirmName") ?? "");
  if (!deleteConfirmationMatches(typed, account.name)) {
    back({
      error: `Delete cancelled: type the account name exactly ("${account.name}") to confirm.`,
    });
  }

  const [destinations, comments, accountInsights, postInsights] =
    await Promise.all([
      prisma.postDestination.count({ where: { socialAccountId: account.id } }),
      prisma.comment.count({ where: { socialAccountId: account.id } }),
      prisma.accountInsightDaily.count({ where: { socialAccountId: account.id } }),
      prisma.postInsight.count({ where: { socialAccountId: account.id } }),
    ]);
  const decision = deleteDecision({
    destinations,
    comments,
    accountInsights,
    postInsights,
  });
  if (!decision.allowed) back({ error: decision.reason });

  await prisma.socialAccount.delete({ where: { id: account.id } });
  await audit(
    "social_account_delete",
    account.id,
    "deleted",
    `Permanently deleted ${account.platform} account "${account.name}" (${account.client.name}) from SocialsHub by ${user.email ?? user.id}. No history existed; nothing was deleted on Meta.`,
    {
      workspaceId: account.workspaceId,
      clientId: account.clientId,
      platform: account.platform,
      externalId: account.externalId,
    },
  );

  revalidatePath("/dashboard/accounts");
  back({
    msg: `"${account.name}" permanently removed from SocialsHub. Nothing was deleted on Facebook/Instagram.`,
  });
}

/**
 * Move an account to another client in the same workspace. The account,
 * its comments and its insights move together; existing posts and ad
 * campaigns stay with the original client (they are that brand's
 * history), and ad-account assignment is managed separately below.
 */
export async function moveSocialAccount(formData: FormData) {
  const user = await requireUser();
  const account = await loadManagedAccount(
    user.id,
    String(formData.get("accountId") ?? ""),
  );
  const targetClientId = String(formData.get("targetClientId") ?? "");
  if (targetClientId === account.clientId) {
    back({ msg: `"${account.name}" is already under ${account.client.name}.` });
  }
  const target = await prisma.client.findFirst({
    where: { id: targetClientId, workspaceId: account.workspaceId },
    select: { id: true, name: true },
  });
  if (!target) back({ error: "Target client not found in this workspace." });

  await prisma.$transaction([
    prisma.socialAccount.update({
      where: { id: account.id },
      data: { clientId: target.id },
    }),
    prisma.comment.updateMany({
      where: { socialAccountId: account.id },
      data: { clientId: target.id },
    }),
    prisma.accountInsightDaily.updateMany({
      where: { socialAccountId: account.id },
      data: { clientId: target.id },
    }),
    prisma.postInsight.updateMany({
      where: { socialAccountId: account.id },
      data: { clientId: target.id },
    }),
  ]);
  await audit(
    "social_account_move",
    account.id,
    "moved",
    `Moved ${account.platform} account "${account.name}" from ${account.client.name} to ${target.name} by ${user.email ?? user.id}. Comments/insights moved; posts/ads history stayed with ${account.client.name}.`,
    {
      workspaceId: account.workspaceId,
      fromClientId: account.clientId,
      toClientId: target.id,
    },
  );

  revalidatePath("/dashboard/accounts");
  back({ msg: `"${account.name}" moved to ${target.name}.` });
}

async function loadPending(
  userId: string,
  pendingId: string,
  opts?: { missingMeansDone?: boolean },
) {
  const pending = await prisma.pendingMetaConnection.findFirst({
    where: {
      id: pendingId,
      workspace: { members: { some: { userId } } },
    },
  });
  if (!pending) {
    // Confirm is idempotent: a double-submit (or refresh after success)
    // finds the staged session already consumed — that is success, not
    // an error. The connected accounts are listed below either way.
    if (opts?.missingMeansDone) {
      back({
        msg: "That connection was already confirmed — your connected accounts are listed below. Click Connect Meta if anything is still missing.",
      });
    }
    back({ error: "That connection session was not found. Click Connect Meta again." });
  }
  await requireWorkspaceMember(userId, pending.workspaceId, MANAGER_ROLES);
  if (pending.expiresAt.getTime() < Date.now()) {
    await prisma.pendingMetaConnection.deleteMany({ where: { id: pending.id } });
    back({
      error: "That connection session expired (30 minutes). Click Connect Meta again — nothing was connected.",
    });
  }
  return pending;
}

/**
 * Confirm the assignment picker: each discovered Page/IG goes to the
 * chosen client, or is skipped ("Don't connect"). Already-known
 * accounts update token/status in place (and move if a different client
 * was chosen). Plan limit is enforced for genuinely new accounts; if
 * the selection exceeds it, nothing is saved and the picker stays open
 * so the manager can choose fewer.
 */
export async function confirmPendingConnection(formData: FormData) {
  const user = await requireUser();
  const pending = await loadPending(user.id, String(formData.get("pendingId") ?? ""), {
    missingMeansDone: true,
  });
  const pendingAccounts = pending.accounts as unknown as PendingAccount[];

  const clients = await prisma.client.findMany({
    where: { workspaceId: pending.workspaceId },
    select: { id: true, name: true },
  });
  const choices = pendingAccounts.map((_, index) =>
    formData.get(`assign_${index}`)?.toString(),
  );
  const validated = validateAssignments(
    choices,
    pendingAccounts.length,
    new Set(clients.map((c) => c.id)),
  );
  if (!validated.ok) {
    redirect(
      `/dashboard/accounts?pending=${pending.id}&error=${encodeURIComponent(validated.error)}`,
    );
  }

  const existing = await prisma.socialAccount.findMany({
    where: { workspaceId: pending.workspaceId },
    select: { platform: true, externalId: true },
  });
  const existingKeys = new Set(existing.map((a) => `${a.platform}:${a.externalId}`));
  const newCount = validated.assignments.filter(({ index }) => {
    const a = pendingAccounts[index];
    return !existingKeys.has(`${a.platform}:${a.externalId}`);
  }).length;
  if (newCount > 0) {
    const check = await checkWorkspaceLimit(pending.workspaceId, "accounts", newCount);
    if (!check.ok) {
      redirect(
        `/dashboard/accounts?pending=${pending.id}&error=${encodeURIComponent(
          `${check.message} Choose "Don't connect" for some accounts, or upgrade the plan, then confirm again.`,
        )}`,
      );
    }
  }

  const now = new Date();
  let firstFacebookAccountId: string | null = null;
  const savedNames: string[] = [];
  const savedFacebookPages: Parameters<
    typeof subscribePageWebhooksBestEffort
  >[0][] = [];
  for (const { index, clientId } of validated.assignments) {
    const account = pendingAccounts[index];
    const data = {
      clientId,
      name: account.name,
      username: account.username,
      profileUrl: account.profileUrl,
      accessTokenEncrypted: account.accessTokenEncrypted,
      scopes: account.scopes,
      tokenExpiresAt: account.tokenExpiresAt ? new Date(account.tokenExpiresAt) : null,
      status: "connected" as const,
      capabilities: account.capabilities as Prisma.InputJsonValue,
      lastSyncedAt: now,
    };
    const saved = await prisma.socialAccount.upsert({
      where: {
        workspaceId_platform_externalId: {
          workspaceId: pending.workspaceId,
          platform: account.platform,
          externalId: account.externalId,
        },
      },
      create: {
        workspaceId: pending.workspaceId,
        platform: account.platform,
        externalId: account.externalId,
        ...data,
      },
      update: data,
    });
    if (account.platform === "facebook") {
      if (!firstFacebookAccountId) firstFacebookAccountId = saved.id;
      savedFacebookPages.push({
        id: saved.id,
        workspaceId: pending.workspaceId,
        clientId,
        name: account.name,
        externalId: account.externalId,
        accessTokenEncrypted: account.accessTokenEncrypted,
      });
    }
    savedNames.push(account.name);
  }

  // Subscribe each connected Page to comment webhooks — without this
  // per-Page call Meta never delivers its events. Best-effort: a
  // failure never fails the connection; the Accounts page button
  // ("Enable comment webhooks") retries it.
  const webhookOutcomes = await Promise.all(
    savedFacebookPages.map(async (page) => ({
      name: page.name,
      ...(await subscribePageWebhooksBestEffort(page)),
    })),
  );
  const webhookOk = webhookOutcomes.filter((o) => o.ok).map((o) => o.name);
  const webhookFailed = webhookOutcomes.filter((o) => !o.ok);

  // Link still-unlinked ad accounts to a connected Facebook account so
  // the Ads page has a token to work with. Client assignment of ad
  // accounts stays a separate, explicit choice below.
  if (firstFacebookAccountId) {
    await prisma.adAccount.updateMany({
      where: { workspaceId: pending.workspaceId, socialAccountId: null },
      data: { socialAccountId: firstFacebookAccountId },
    });
  }

  await prisma.pendingMetaConnection.deleteMany({ where: { id: pending.id } });
  await audit(
    "social_account_connect",
    pending.id,
    "connected",
    `Connected ${savedNames.length} account(s) (${savedNames.join(", ") || "none"}) and skipped ${validated.skipped} via assignment picker by ${user.email ?? user.id}.`,
    { workspaceId: pending.workspaceId, connected: savedNames.length, skipped: validated.skipped },
  );

  revalidatePath("/dashboard/accounts");
  const webhookNote =
    webhookOk.length > 0
      ? ` Comment webhooks enabled for: ${webhookOk.join(", ")}.`
      : "";
  const webhookFailNote =
    webhookFailed.length > 0
      ? ` ⚠️ Comment webhooks could not be enabled for ${webhookFailed
          .map((o) => `"${o.name}" (${o.error})`)
          .join(", ")} — use "Enable comment webhooks" next to the Page below to retry.`
      : "";
  back({
    msg:
      savedNames.length > 0
        ? `Connected ${savedNames.length} account(s): ${savedNames.join(", ")}.${validated.skipped ? ` Skipped ${validated.skipped}.` : ""}${webhookNote}${webhookFailNote} Assign ad accounts to clients below.`
        : "No accounts connected — everything was set to \"Don't connect\".",
  });
}

/** Cancel the picker: staged tokens are deleted, nothing connects. */
export async function cancelPendingConnection(formData: FormData) {
  const user = await requireUser();
  const pending = await loadPending(user.id, String(formData.get("pendingId") ?? ""));
  await prisma.pendingMetaConnection.deleteMany({ where: { id: pending.id } });
  await audit(
    "social_account_connect",
    pending.id,
    "cancelled",
    `Assignment picker cancelled by ${user.email ?? user.id}; staged tokens deleted, nothing connected.`,
    { workspaceId: pending.workspaceId },
  );
  revalidatePath("/dashboard/accounts");
  back({ msg: "Connection cancelled — nothing was connected." });
}
