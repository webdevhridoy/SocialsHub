import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { WorkspaceRole } from "@prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const WORKSPACE_COOKIE = "sh_workspace";
export const CLIENT_COOKIE = "sh_client";

/** Roles allowed to manage clients/workspace settings in M1. */
export const MANAGER_ROLES: WorkspaceRole[] = ["owner", "admin", "manager"];

/** Roles allowed to activate ads / change the ad budget cap (M8). */
export const OWNER_ADMIN_ROLES: WorkspaceRole[] = ["owner", "admin"];

/** Roles allowed to create/edit content (media uploads, post drafts) in M3. */
export const EDITOR_ROLES: WorkspaceRole[] = [
  "owner",
  "admin",
  "manager",
  "editor",
  "designer",
];

export async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return session.user;
}

/** All workspaces the user belongs to, with their role and clients. */
export async function getMemberships(userId: string) {
  return prisma.workspaceMember.findMany({
    where: { userId },
    include: {
      workspace: {
        include: {
          clients: {
            where: { status: { not: "archived" } },
            orderBy: { name: "asc" },
            include: { brandProfile: true },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });
}

export type Membership = Awaited<ReturnType<typeof getMemberships>>[number];

/**
 * Resolve the active workspace + client for the signed-in user.
 * Selection comes from cookies but is always re-validated against
 * membership — a forged cookie can never reach another tenant's data.
 */
// cache(): layout + page both call this per request; dedupe the
// auth + membership queries instead of running them twice.
export const getActiveContext = cache(async () => {
  const user = await requireUser();
  const [memberships, cookieStore] = await Promise.all([
    getMemberships(user.id),
    cookies(),
  ]);
  if (memberships.length === 0) {
    return { user, memberships, membership: null, workspace: null, client: null };
  }

  const wantedWorkspace = cookieStore.get(WORKSPACE_COOKIE)?.value;
  const wantedClient = cookieStore.get(CLIENT_COOKIE)?.value;

  const membership =
    memberships.find((m) => m.workspaceId === wantedWorkspace) ?? memberships[0];
  const workspace = membership.workspace;
  const client =
    workspace.clients.find((c) => c.id === wantedClient) ?? workspace.clients[0] ?? null;

  return { user, memberships, membership, workspace, client };
});

/**
 * Authorization gate for mutations: the user must be a member of the
 * workspace (optionally with one of the given roles). Throws on violation.
 */
export async function requireWorkspaceMember(
  userId: string,
  workspaceId: string,
  roles?: WorkspaceRole[],
) {
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
  });
  if (!membership) throw new Error("You do not have access to this workspace.");
  if (roles && !roles.includes(membership.role)) {
    throw new Error("Your role does not allow this action.");
  }
  return membership;
}

/** Fetch a client only if it belongs to a workspace the user is a member of. */
export async function getClientForUser(userId: string, clientId: string) {
  return prisma.client.findFirst({
    where: {
      id: clientId,
      workspace: { members: { some: { userId } } },
    },
    include: { brandProfile: true, workspace: true },
  });
}

export function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "client";
}
