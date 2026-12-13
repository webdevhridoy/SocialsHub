import { NextResponse, type NextRequest } from "next/server";
import { encryptToken } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { verifyOAuthState } from "@/lib/oauth-state";
import { MetaApiError, metaProvider } from "@/lib/providers/meta";
import { MANAGER_ROLES, requireUser, requireWorkspaceMember } from "@/lib/tenant";
import { discoverAdAccounts } from "@/lib/meta-ads";
import { checkWorkspaceLimit } from "@/lib/usage";

export const dynamic = "force-dynamic";

/**
 * Meta OAuth callback: validate signed state + membership again, exchange
 * the code for a long-lived user token, discover Pages + linked Instagram
 * accounts, and upsert them under the workspace/client from the state with
 * AES-256-GCM encrypted tokens. Tokens are never logged or returned.
 */
export async function GET(request: NextRequest) {
  const accountsUrl = new URL("/dashboard/accounts", request.url);
  const params = request.nextUrl.searchParams;

  const user = await requireUser();

  if (params.get("error")) {
    // User cancelled on Meta's dialog, or Meta refused the request.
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

    // M10: plan limit on connected accounts, best-effort. Reconnecting
    // an already-known account never counts twice; only NEW accounts
    // consume slots. Excess new accounts are skipped (not silently
    // dropped without a message — the redirect says so).
    const existing = await prisma.socialAccount.findMany({
      where: { workspaceId: state.workspaceId },
      select: { platform: true, externalId: true },
    });
    const existingKeys = new Set(existing.map((a) => `${a.platform}:${a.externalId}`));
    const newAccounts = discovered.filter(
      (a) => !existingKeys.has(`${a.platform}:${a.externalId}`),
    );
    let allowedNew = newAccounts.length;
    if (newAccounts.length > 0) {
      const accountCheck = await checkWorkspaceLimit(
        state.workspaceId,
        "accounts",
        newAccounts.length,
      );
      if (!accountCheck.ok) allowedNew = accountCheck.remaining;
    }
    const skippedForLimit = newAccounts.length - allowedNew;
    let newSeen = 0;
    const toSave = discovered.filter((account) => {
      if (existingKeys.has(`${account.platform}:${account.externalId}`)) return true;
      newSeen += 1;
      return newSeen <= allowedNew;
    });
    if (toSave.length === 0) {
      accountsUrl.searchParams.set("error", "plan_limit_accounts");
      return NextResponse.redirect(accountsUrl);
    }

    const now = new Date();
    let firstFacebookAccountId: string | null = null;
    for (const account of toSave) {
      const data = {
        clientId: state.clientId,
        name: account.name,
        username: account.username,
        profileUrl: account.profileUrl,
        accessTokenEncrypted: encryptToken(account.accessToken),
        scopes: account.scopes,
        tokenExpiresAt: account.tokenExpiresAt,
        status: "connected" as const,
        capabilities: account.capabilities,
        lastSyncedAt: now,
      };
      const saved = await prisma.socialAccount.upsert({
        where: {
          workspaceId_platform_externalId: {
            workspaceId: state.workspaceId,
            platform: account.platform,
            externalId: account.externalId,
          },
        },
        create: {
          workspaceId: state.workspaceId,
          platform: account.platform,
          externalId: account.externalId,
          ...data,
        },
        update: data,
      });
      if (account.platform === "facebook" && !firstFacebookAccountId) {
        firstFacebookAccountId = saved.id;
      }
    }

    // M8: ad-account discovery needs the user token, which is only
    // available here (M2 deliberately does not store it). Best-effort:
    // a failure (e.g. ads scopes declined) must not break connecting
    // Pages/IG — the Accounts page can retry / reconnect later.
    const adDiscovery = await discoverAdAccounts({
      accessToken: longLived.accessToken,
      workspaceId: state.workspaceId,
      defaultClientId: state.clientId,
      socialAccountId: firstFacebookAccountId,
    });
    if (!adDiscovery.ok) {
      console.error("Ad account discovery skipped:", adDiscovery.error);
    }

    accountsUrl.searchParams.set("success", String(toSave.length));
    if (skippedForLimit > 0) {
      accountsUrl.searchParams.set("skipped", String(skippedForLimit));
    }
    return NextResponse.redirect(accountsUrl);
  } catch (error) {
    // Log only the safe message (MetaApiError messages contain no tokens).
    console.error(
      "Meta connect failed:",
      error instanceof MetaApiError ? error.message : "unexpected error",
    );
    accountsUrl.searchParams.set("error", "connect_failed");
    return NextResponse.redirect(accountsUrl);
  }
}
