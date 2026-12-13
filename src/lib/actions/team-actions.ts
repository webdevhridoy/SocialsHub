"use server";

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma, WorkspaceRole } from "@prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  generateInviteToken,
  hashInviteToken,
  inviteExpiry,
  inviteValidity,
} from "@/lib/plans";
import { rateLimitInviteAccept } from "@/lib/rate-limit";
import {
  OWNER_ADMIN_ROLES,
  WORKSPACE_COOKIE,
  requireUser,
  requireWorkspaceMember,
} from "@/lib/tenant";
import { checkWorkspaceLimit } from "@/lib/usage";

/**
 * Team management (M10): invites, roles, member removal.
 *
 * Rules (enforced server-side, never just in the UI):
 * - Only owner/admin manage the team.
 * - Admins cannot grant or modify the owner role; only an owner can
 *   make another owner.
 * - The last owner can never be demoted or removed.
 * - Seat plan limit counts members + pending invites.
 * - Invite raw tokens are shown once (copyable link); only the
 *   SHA-256 hash is stored. No email service yet — SMTP later.
 */

const TEAM_PATH = "/dashboard/team";
const ALL_ROLES: WorkspaceRole[] = [
  "owner",
  "admin",
  "manager",
  "editor",
  "designer",
  "analyst",
  "client_reviewer",
  "viewer",
];

function backTo(params: Record<string, string>): never {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  redirect(`${TEAM_PATH}?${search.toString()}`);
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

function parseRole(value: FormDataEntryValue | null): WorkspaceRole | null {
  const role = String(value ?? "");
  return (ALL_ROLES as string[]).includes(role) ? (role as WorkspaceRole) : null;
}

export async function inviteMemberAction(formData: FormData) {
  const user = await requireUser();
  const workspaceId = String(formData.get("workspaceId") ?? "");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const role = parseRole(formData.get("role"));
  const membership = await requireWorkspaceMember(user.id, workspaceId, OWNER_ADMIN_ROLES);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) backTo({ error: "Enter a valid email address." });
  if (!role) backTo({ error: "Choose a valid role." });
  if (role === "owner" && membership.role !== "owner") {
    backTo({ error: "Only a workspace owner can invite another owner." });
  }

  const existingMember = await prisma.workspaceMember.findFirst({
    where: { workspaceId, user: { email } },
    select: { id: true },
  });
  if (existingMember) backTo({ error: "That email is already a member of this workspace." });

  const seatCheck = await checkWorkspaceLimit(workspaceId, "seats");
  if (!seatCheck.ok) backTo({ error: seatCheck.message });

  const rawToken = generateInviteToken();
  const invite = await prisma.workspaceInvite.create({
    data: {
      workspaceId,
      email,
      role,
      tokenHash: hashInviteToken(rawToken),
      expiresAt: inviteExpiry(),
      invitedById: user.id,
    },
  });
  await audit(
    "team_invite",
    invite.id,
    "created",
    `Invited ${email} as ${role}.`,
    { workspaceId, email, role, actorId: user.id },
  );
  revalidatePath(TEAM_PATH);
  // The raw token travels in the redirect so the page can show the
  // copyable link once. It is never stored or logged.
  backTo({ invite: rawToken, email });
}

export async function revokeInviteAction(formData: FormData) {
  const user = await requireUser();
  const workspaceId = String(formData.get("workspaceId") ?? "");
  const inviteId = String(formData.get("inviteId") ?? "");
  await requireWorkspaceMember(user.id, workspaceId, OWNER_ADMIN_ROLES);

  const invite = await prisma.workspaceInvite.findFirst({
    where: { id: inviteId, workspaceId, acceptedAt: null },
  });
  if (!invite) backTo({ error: "Invite not found (already accepted or revoked)." });
  await prisma.workspaceInvite.delete({ where: { id: invite.id } });
  await audit("team_invite", invite.id, "revoked", `Revoked invite for ${invite.email}.`, {
    workspaceId,
    email: invite.email,
    actorId: user.id,
  });
  revalidatePath(TEAM_PATH);
  backTo({ msg: `Invite for ${invite.email} revoked.` });
}

async function loadTargetMember(workspaceId: string, memberId: string) {
  return prisma.workspaceMember.findFirst({
    where: { id: memberId, workspaceId },
    include: { user: { select: { id: true, email: true, name: true } } },
  });
}

async function ownerCount(workspaceId: string): Promise<number> {
  return prisma.workspaceMember.count({ where: { workspaceId, role: "owner" } });
}

export async function changeMemberRoleAction(formData: FormData) {
  const user = await requireUser();
  const workspaceId = String(formData.get("workspaceId") ?? "");
  const memberId = String(formData.get("memberId") ?? "");
  const role = parseRole(formData.get("role"));
  const membership = await requireWorkspaceMember(user.id, workspaceId, OWNER_ADMIN_ROLES);
  if (!role) backTo({ error: "Choose a valid role." });

  const target = await loadTargetMember(workspaceId, memberId);
  if (!target) backTo({ error: "Member not found in this workspace." });
  if (target.role === role) backTo({ msg: "Role unchanged." });

  if ((role === "owner" || target.role === "owner") && membership.role !== "owner") {
    backTo({ error: "Only a workspace owner can grant or change the owner role." });
  }
  if (target.role === "owner" && role !== "owner" && (await ownerCount(workspaceId)) <= 1) {
    backTo({ error: "Cannot demote the last owner. Make another member owner first." });
  }

  await prisma.workspaceMember.update({ where: { id: target.id }, data: { role } });
  await audit(
    "team_role",
    target.id,
    "changed",
    `Changed ${target.user.email} from ${target.role} to ${role}.`,
    { workspaceId, memberUserId: target.userId, from: target.role, to: role, actorId: user.id },
  );
  revalidatePath(TEAM_PATH);
  backTo({ msg: `${target.user.email} is now ${role}.` });
}

export async function removeMemberAction(formData: FormData) {
  const user = await requireUser();
  const workspaceId = String(formData.get("workspaceId") ?? "");
  const memberId = String(formData.get("memberId") ?? "");
  const membership = await requireWorkspaceMember(user.id, workspaceId, OWNER_ADMIN_ROLES);

  const target = await loadTargetMember(workspaceId, memberId);
  if (!target) backTo({ error: "Member not found in this workspace." });
  if (target.role === "owner" && membership.role !== "owner") {
    backTo({ error: "Only a workspace owner can remove an owner." });
  }
  if (target.role === "owner" && (await ownerCount(workspaceId)) <= 1) {
    backTo({ error: "Cannot remove the last owner of the workspace." });
  }

  await prisma.workspaceMember.delete({ where: { id: target.id } });
  await audit("team_member", target.id, "removed", `Removed ${target.user.email} (${target.role}).`, {
    workspaceId,
    memberUserId: target.userId,
    role: target.role,
    actorId: user.id,
  });
  revalidatePath(TEAM_PATH);
  backTo({ msg: `${target.user.email} removed from the workspace.` });
}

/**
 * Accept an invite. Called from /invite/[token] when signed in.
 * The signed-in email must match the invited email — a forwarded link
 * cannot join someone else. Rate-limited per user + IP.
 */
export async function acceptInviteAction(formData: FormData) {
  const rawToken = String(formData.get("token") ?? "");
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/invite/${rawToken}`)}`);
  }
  const headerStore = await headers();
  const ip = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const limited = rateLimitInviteAccept(`${session.user.id}:${ip}`);
  if (!limited.ok) {
    redirect(
      `/invite/${rawToken}?error=${encodeURIComponent(`Too many attempts. Try again in ${limited.retryAfterSeconds}s.`)}`,
    );
  }

  const invite = await prisma.workspaceInvite.findUnique({
    where: { tokenHash: hashInviteToken(rawToken) },
    include: { workspace: { select: { id: true, name: true } } },
  });
  if (!invite) redirect(`/invite/${rawToken}?error=${encodeURIComponent("This invite link is invalid.")}`);
  const validity = inviteValidity(invite);
  if (validity !== "valid") {
    redirect(
      `/invite/${rawToken}?error=${encodeURIComponent(
        validity === "accepted"
          ? "This invite was already accepted."
          : "This invite has expired. Ask for a new link.",
      )}`,
    );
  }
  if (invite.email !== session.user.email.toLowerCase()) {
    redirect(
      `/invite/${rawToken}?error=${encodeURIComponent(
        `This invite is for ${invite.email}. Log in with that email to accept it.`,
      )}`,
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.workspaceMember.upsert({
      where: {
        workspaceId_userId: { workspaceId: invite.workspaceId, userId: session.user.id },
      },
      create: { workspaceId: invite.workspaceId, userId: session.user.id, role: invite.role },
      update: {}, // already a member: keep existing role, still consume invite
    });
    await tx.workspaceInvite.update({
      where: { id: invite.id },
      data: { acceptedAt: new Date() },
    });
  });
  await audit(
    "team_invite",
    invite.id,
    "accepted",
    `${invite.email} joined as ${invite.role}.`,
    { workspaceId: invite.workspaceId, email: invite.email, role: invite.role, actorId: session.user.id },
  );

  const store = await cookies();
  store.set(WORKSPACE_COOKIE, invite.workspaceId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard?msg=" + encodeURIComponent(`Welcome to ${invite.workspace.name}!`));
}
