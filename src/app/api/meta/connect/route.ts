import { NextResponse, type NextRequest } from "next/server";
import { isEncryptionConfigured } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { createOAuthState } from "@/lib/oauth-state";
import { isMetaConfigured, metaProvider } from "@/lib/providers/meta";
import { MANAGER_ROLES, getActiveContext, requireWorkspaceMember } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/**
 * Start Meta OAuth for the active workspace + client.
 * Only workspace managers (owner/admin/manager) may connect accounts.
 * With ?accountId=<id> this is a per-account Reconnect: the flow is
 * scoped to that account's workspace/client and the callback updates
 * only the matching Page/IG (token + status), never duplicates and
 * never reassigns other discovered accounts.
 */
export async function GET(request: NextRequest) {
  const accountsUrl = new URL("/dashboard/accounts", request.url);
  const { user, workspace, client } = await getActiveContext();
  const reconnectAccountId = request.nextUrl.searchParams.get("accountId");

  if (!workspace || !client) {
    accountsUrl.searchParams.set("error", "no_client");
    return NextResponse.redirect(accountsUrl);
  }
  try {
    await requireWorkspaceMember(user.id, workspace.id, MANAGER_ROLES);
  } catch {
    accountsUrl.searchParams.set("error", "forbidden");
    return NextResponse.redirect(accountsUrl);
  }
  if (!isMetaConfigured() || !isEncryptionConfigured()) {
    accountsUrl.searchParams.set("error", "meta_not_configured");
    return NextResponse.redirect(accountsUrl);
  }

  let clientId = client.id;
  if (reconnectAccountId) {
    const account = await prisma.socialAccount.findFirst({
      where: { id: reconnectAccountId, workspaceId: workspace.id },
      select: { id: true, clientId: true },
    });
    if (!account) {
      accountsUrl.searchParams.set("error", "reconnect_not_found");
      return NextResponse.redirect(accountsUrl);
    }
    clientId = account.clientId;
  }

  const state = createOAuthState({
    userId: user.id,
    workspaceId: workspace.id,
    clientId,
    ...(reconnectAccountId ? { reconnectAccountId } : {}),
  });
  return NextResponse.redirect(metaProvider.getAuthUrl(state));
}
