import { NextResponse, type NextRequest } from "next/server";
import { encryptToken } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { verifyOAuthState } from "@/lib/oauth-state";
import { MetaApiError, metaProvider } from "@/lib/providers/meta";
import { MANAGER_ROLES, requireUser, requireWorkspaceMember } from "@/lib/tenant";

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

    const now = new Date();
    for (const account of discovered) {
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
      await prisma.socialAccount.upsert({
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
    }

    accountsUrl.searchParams.set("success", String(discovered.length));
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
