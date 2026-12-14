import "server-only";
import { decryptToken } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { subscribePageToCommentWebhooks } from "@/lib/meta-webhooks";

/**
 * Server-side glue between stored accounts and the pure Graph call in
 * meta-webhooks.ts: decrypt the Page token (never logged/returned),
 * subscribe, and audit the outcome in JobLog. Kept out of the
 * "use server" actions file so it is not exposed as a server action.
 */

/**
 * Best-effort: subscribe a connected Facebook Page to comment webhooks
 * and audit the outcome. Never throws — a subscription failure must not
 * fail connecting/reconnecting; the Accounts page button can retry.
 * Returns a short human outcome for the redirect message.
 */
export async function subscribePageWebhooksBestEffort(account: {
  id: string;
  workspaceId: string;
  clientId: string;
  name: string;
  externalId: string;
  accessTokenEncrypted: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  let result: { ok: boolean; error?: string };
  try {
    const token = account.accessTokenEncrypted
      ? decryptToken(account.accessTokenEncrypted)
      : null;
    result = await subscribePageToCommentWebhooks(account.externalId, token);
  } catch {
    result = { ok: false, error: "Stored Page token could not be read." };
  }
  try {
    await prisma.jobLog.create({
      data: {
        type: "social_account_webhook_subscribe",
        refId: account.id,
        status: result.ok ? "subscribed" : "failed",
        message: result.ok
          ? `Subscribed Facebook Page "${account.name}" to comment webhooks (feed).`
          : `Comment webhook subscription failed for Facebook Page "${account.name}": ${result.error}`,
        metadata: { workspaceId: account.workspaceId, clientId: account.clientId },
      },
    });
  } catch {
    // Audit failure must not mask the subscription outcome.
  }
  return result;
}

