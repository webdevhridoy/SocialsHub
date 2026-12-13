import { NextResponse, type NextRequest } from "next/server";
import { isEncryptionConfigured } from "@/lib/crypto";
import { createOAuthState } from "@/lib/oauth-state";
import { isMetaConfigured, metaProvider } from "@/lib/providers/meta";
import { MANAGER_ROLES, getActiveContext, requireWorkspaceMember } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/**
 * Start Meta OAuth for the active workspace + client.
 * Only workspace managers (owner/admin/manager) may connect accounts.
 */
export async function GET(request: NextRequest) {
  const accountsUrl = new URL("/dashboard/accounts", request.url);
  const { user, workspace, client } = await getActiveContext();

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

  const state = createOAuthState({
    userId: user.id,
    workspaceId: workspace.id,
    clientId: client.id,
  });
  return NextResponse.redirect(metaProvider.getAuthUrl(state));
}
