import "server-only";
import { prisma } from "@/lib/db";
import {
  checkLimit,
  type LimitCheck,
  type LimitKind,
  type PlanId,
  type UsageCounts,
} from "@/lib/plans";

/**
 * Workspace usage counting + plan-limit enforcement (M10).
 * Counts are always scoped to one workspace (tenant isolation).
 *  - clients: non-archived clients
 *  - accounts: social accounts not disconnected
 *  - seats: workspace members + pending (unaccepted, unexpired) invites
 *  - aiPerMonth: AiGeneration rows since the 1st of the current month (UTC)
 */

export async function getWorkspaceUsage(workspaceId: string): Promise<UsageCounts> {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [clients, accounts, members, pendingInvites, aiPerMonth] = await Promise.all([
    prisma.client.count({
      where: { workspaceId, status: { not: "archived" } },
    }),
    prisma.socialAccount.count({
      where: { workspaceId, status: { not: "disconnected" } },
    }),
    prisma.workspaceMember.count({ where: { workspaceId } }),
    prisma.workspaceInvite.count({
      where: { workspaceId, acceptedAt: null, expiresAt: { gt: now } },
    }),
    prisma.aiGeneration.count({
      where: { workspaceId, createdAt: { gte: monthStart } },
    }),
  ]);
  return { clients, accounts, seats: members + pendingInvites, aiPerMonth };
}

export async function getWorkspacePlan(workspaceId: string): Promise<PlanId> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { plan: true },
  });
  return workspace?.plan ?? "free";
}

/** Check one limit for a workspace. Callers decide how to surface it. */
export async function checkWorkspaceLimit(
  workspaceId: string,
  kind: LimitKind,
  adding = 1,
): Promise<LimitCheck> {
  const [plan, usage] = await Promise.all([
    getWorkspacePlan(workspaceId),
    getWorkspaceUsage(workspaceId),
  ]);
  return checkLimit(usage, plan, kind, adding);
}
