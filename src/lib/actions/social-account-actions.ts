"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { MANAGER_ROLES, requireUser, requireWorkspaceMember } from "@/lib/tenant";

/**
 * Disconnect a social account: membership + manager role re-checked
 * server-side, tokens cleared so nothing usable remains at rest.
 */
export async function disconnectSocialAccount(formData: FormData) {
  const user = await requireUser();
  const accountId = String(formData.get("accountId") ?? "");

  const account = await prisma.socialAccount.findFirst({
    where: {
      id: accountId,
      workspace: { members: { some: { userId: user.id } } },
    },
    select: { id: true, workspaceId: true },
  });
  if (!account) throw new Error("Account not found in your workspaces.");
  await requireWorkspaceMember(user.id, account.workspaceId, MANAGER_ROLES);

  await prisma.socialAccount.update({
    where: { id: account.id },
    data: {
      status: "disconnected",
      accessTokenEncrypted: null,
      refreshTokenEncrypted: null,
      tokenExpiresAt: null,
    },
  });

  revalidatePath("/dashboard/accounts");
  redirect("/dashboard/accounts?disconnected=1");
}
