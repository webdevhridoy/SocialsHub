import { NextResponse, type NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import type { PendingAccount } from "@/lib/account-manager";
import { encryptToken } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { verifyOAuthState } from "@/lib/oauth-state";
import { MetaApiError, metaProvider } from "@/lib/providers/meta";
import { MANAGER_ROLES, requireUser, requireWorkspaceMember } from "@/lib/tenant";
import { discoverAdAccounts } from "@/lib/meta-ads";
import { subscribePageWebhooksBestEffort } from "@/lib/meta-webhook-subscribe";

export const dynamic = "force-dynamic";

const PENDING_TTL_MS = 30 * 60 * 1000;

/**
 * Meta OAuth callback: validate signed state + membership again, exchange
 * the code for a long-lived user token, discover Pages + linked Instagram
 * accounts.
 *
 * Two modes:
 * - Reconnect (state.reconnectAccountId): update ONLY the matching
 *   existing account's token/status in place — no duplicates, no other
 *   discovered account is touched or reassigned.
 * - Fresh connect: discovered accounts are staged in
 *   PendingMetaConnection (tokens AES-256-GCM encrypted) and the manager
 *   assigns each Page/IG to a client — or "Don't connect" — on the
 *   Accounts page. Nothing is silently attached to the active client.
 *
 * Ad accounts are discovered here (the user token exists only now) and
 * left UNASSIGNED for new rows; existing human assignments are kept.
 * Tokens are never logged or returned.
 */
export async function GET(request: NextRequest) {
  const accountsUrl = new URL("/dashboard/accounts", request.url);
  const params = request.nextUrl.searchParams;

  const user = await requireUser();

  if (params.get("error")) {
    accountsUrl.searchParams.set("error", "meta_denied");
    return NextResponse.redirect(accountsUrl);
  }

  const state = verifyOAuthState(params.get("state"));
  const code = params.get("code");
  if (!state || state.userId !== user.id || !code) {
    accountsUrl.searchParams.set("error", "invalid_state");
    return NextResponse.redirect(accountsUrl);
  }

  try {
    await requireWorkspaceMember(user.id, state.workspaceId, MANAGER_ROLES);
    const client = await prisma.client.findFirst({
      where: { id: state.clientId, workspaceId: state.workspaceId },
      select: { id: true },
    });
    if (!client) throw new Error("Client not found in workspace.");

    const shortLived = await metaProvider.exchangeCode(code);
    const longLived = await metaProvider.getLongLivedToken(shortLived.accessToken);
    const discovered = await metaProvider.listAccounts(longLived);

    if (discovered.length === 0) {
      accountsUrl.searchParams.set("error", "no_pages");
      return NextResponse.redirect(accountsUrl);
    }

    const now = new Date();

    if (state.reconnectAccountId) {
      const target = await prisma.socialAccount.findFirst({
        where: { id: state.reconnectAccountId, workspaceId: state.workspaceId },
        select: { id: true, platform: true, externalId: true, name: true, clientId: true },
      });
      const match = target
        ? discovered.find(
            (a) => a.platform === target.platform && a.externalId === target.externalId,
          )
        : undefined;
      if (!target || !match) {
        accountsUrl.searchParams.set("error", "reconnect_not_found");
        return NextResponse.redirect(accountsUrl);
      }
      await prisma.socialAccount.update({
        where: { id: target.id },
        data: {
          name: match.name,
          username: match.username,
          profileUrl: match.profileUrl,
          accessTokenEncrypted: encryptToken(match.accessToken),
          scopes: match.scopes,
          tokenExpiresAt: match.tokenExpiresAt,
          status: "connected",
          capabilities: match.capabilities as Prisma.InputJsonValue,
          lastSyncedAt: now,
        },
      });
      await prisma.jobLog.create({
        data: {
          type: "social_account_reconnect",
          refId: target.id,
          status: "connected",
          message: `Reconnected ${target.platform} account "${target.name}" by ${user.email ?? user.id}.`,
          metadata: { workspaceId: state.workspaceId, clientId: target.clientId },
        },
      });
      // Refresh ad-account discovery with the fresh user token; new ad
      // accounts stay unassigned, existing assignments are preserved.
      const adDiscovery = await discoverAdAccounts({
        accessToken: longLived.accessToken,
        workspaceId: state.workspaceId,
        defaultClientId: null,
        socialAccountId: target.platform === "facebook" ? target.id : null,
      });
      if (!adDiscovery.ok) {
        console.error("Ad account discovery skipped:", adDiscovery.error);
      }
      // Re-subscribe the Page to comment webhooks with the fresh token
      // (best-effort — never fails the reconnect; the Accounts page
      // "Enable comment webhooks" button retries).
      let webhookNote = "";
      if (target.platform === "facebook") {
        const outcome = await subscribePageWebhooksBestEffort({
          id: target.id,
          workspaceId: state.workspaceId,
          clientId: target.clientId,
          name: target.name,
          externalId: target.externalId,
          accessTokenEncrypted: encryptToken(match.accessToken),
        });
        webhookNote = outcome.ok
          ? " Comment webhooks enabled."
          : ` ⚠️ Comment webhooks could not be enabled (${outcome.error}) — use "Enable comment webhooks" next to the Page below to retry.`;
      }
      accountsUrl.searchParams.set(
        "msg",
        `Reconnected "${target.name}" — token refreshed, same client.${webhookNote}`,
      );
      return NextResponse.redirect(accountsUrl);
    }

    // Fresh connect: stage for the assignment picker. Replace any stale
    // pending rows for this workspace first.
    await prisma.pendingMetaConnection.deleteMany({
      where: {
        workspaceId: state.workspaceId,
        OR: [{ expiresAt: { lt: now } }, { userId: user.id }],
      },
    });
    const pendingAccounts: PendingAccount[] = discovered.map((account) => ({
      platform: account.platform,
      externalId: account.externalId,
      name: account.name,
      username: account.username,
      profileUrl: account.profileUrl,
      accessTokenEncrypted: encryptToken(account.accessToken),
      scopes: account.scopes,
      tokenExpiresAt: account.tokenExpiresAt?.toISOString() ?? null,
      capabilities: account.capabilities as Record<string, unknown>,
    }));
    const pending = await prisma.pendingMetaConnection.create({
      data: {
        workspaceId: state.workspaceId,
        userId: user.id,
        defaultClientId: state.clientId,
        accounts: pendingAccounts as unknown as Prisma.InputJsonValue,
        expiresAt: new Date(now.getTime() + PENDING_TTL_MS),
      },
      select: { id: true },
    });

    const adDiscovery = await discoverAdAccounts({
      accessToken: longLived.accessToken,
      workspaceId: state.workspaceId,
      defaultClientId: null,
      socialAccountId: null,
    });
    if (!adDiscovery.ok) {
      console.error("Ad account discovery skipped:", adDiscovery.error);
    }

    accountsUrl.searchParams.set("pending", pending.id);
    return NextResponse.redirect(accountsUrl);
  } catch (error) {
    console.error(
      "Meta connect failed:",
      error instanceof MetaApiError ? error.message : "unexpected error",
    );
    accountsUrl.searchParams.set("error", "connect_failed");
    return NextResponse.redirect(accountsUrl);
  }
}
