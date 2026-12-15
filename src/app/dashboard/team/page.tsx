import { headers } from "next/headers";
import { prisma } from "@/lib/db";
import { PLAN_LABELS, PLAN_LIMITS } from "@/lib/plans";
import { OWNER_ADMIN_ROLES, getActiveContext } from "@/lib/tenant";
import { getWorkspaceUsage } from "@/lib/usage";
import {
  changeMemberRoleAction,
  inviteMemberAction,
  removeMemberAction,
  revokeInviteAction,
} from "@/lib/actions/team-actions";
import { Button, Card, FieldError, Input, Label } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

const ROLES = [
  "owner",
  "admin",
  "manager",
  "editor",
  "designer",
  "analyst",
  "client_reviewer",
  "viewer",
] as const;

/**
 * Team management (M10): members, invites (copyable link — no email
 * service yet), role changes and removal. Owner protections and the
 * seat plan limit are enforced in team-actions.ts; this page only
 * reflects them.
 */
export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; msg?: string; invite?: string; email?: string }>;
}) {
  const params = await searchParams;
  const { workspace, membership, user } = await getActiveContext();
  if (!workspace || !membership) {
    return <p className="text-sm text-slate-600">No workspace selected.</p>;
  }
  const canManage = OWNER_ADMIN_ROLES.includes(membership.role);
  const isOwner = membership.role === "owner";

  const [members, invites, usage] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: { workspaceId: workspace.id },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.workspaceInvite.findMany({
      where: { workspaceId: workspace.id, acceptedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    }),
    getWorkspaceUsage(workspace.id),
  ]);
  const ownerCount = members.filter((m) => m.role === "owner").length;
  const seatLimit = PLAN_LIMITS[workspace.plan].seats;

  let inviteLink: string | null = null;
  if (params.invite) {
    const headerStore = await headers();
    const origin =
      process.env.AUTH_URL?.replace(/\/$/, "") ??
      `${headerStore.get("x-forwarded-proto") ?? "http"}://${headerStore.get("host") ?? "localhost:3000"}`;
    inviteLink = `${origin}/invite/${params.invite}`;
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Team</h1>
        <p className="mt-1 text-sm text-slate-600">
          {workspace.name} · {usage.seats} of {seatLimit} seats used (
          {PLAN_LABELS[workspace.plan]} plan — members + pending invites).
        </p>
      </div>

      <FieldError message={params.error} />
      {params.msg ? (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          {params.msg}
        </p>
      ) : null}
      {inviteLink ? (
        <Card className="border-emerald-200 bg-emerald-50">
          <h2 className="text-base font-semibold text-emerald-900">
            Invite link for {params.email ?? "your teammate"} — copy and send it
          </h2>
          <p className="mt-1 text-sm text-emerald-800">
            Shown once (only a hash is stored). It expires in 7 days and only works
            for that email address. Email delivery (SMTP) comes later — for now,
            share it via WhatsApp/Messenger yourself.
          </p>
          <Input readOnly value={inviteLink} className="mt-3 font-mono text-xs" aria-label="Invite link" />
        </Card>
      ) : null}

      <Card>
        <h2 className="text-base font-semibold text-slate-900">Members ({members.length})</h2>
        <ul className="mt-3 divide-y divide-slate-100">
          {members.map((member) => {
            const isSelf = member.userId === user.id;
            const lastOwner = member.role === "owner" && ownerCount <= 1;
            const canTouch =
              canManage && !lastOwner && (member.role !== "owner" || isOwner);
            return (
              <li key={member.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {member.user.name ?? member.user.email}
                    {isSelf ? <span className="font-normal text-slate-500"> (you)</span> : null}
                  </p>
                  <p className="truncate text-xs text-slate-500">{member.user.email}</p>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold capitalize text-slate-700">
                  {member.role.replace("_", " ")}
                </span>
                {canTouch ? (
                  <>
                    <form action={changeMemberRoleAction} className="flex items-center gap-2">
                      <input type="hidden" name="workspaceId" value={workspace.id} />
                      <input type="hidden" name="memberId" value={member.id} />
                      <select
                        name="role"
                        defaultValue={member.role}
                        aria-label={`Role for ${member.user.email}`}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm capitalize"
                      >
                        {ROLES.filter((r) => r !== "owner" || isOwner).map((r) => (
                          <option key={r} value={r}>
                            {r.replace("_", " ")}
                          </option>
                        ))}
                      </select>
                      <Button type="submit" variant="secondary">Change</Button>
                    </form>
                    <form action={removeMemberAction}>
                      <input type="hidden" name="workspaceId" value={workspace.id} />
                      <input type="hidden" name="memberId" value={member.id} />
                      <Button type="submit" variant="secondary">Remove</Button>
                    </form>
                  </>
                ) : lastOwner ? (
                  <span className="text-xs text-slate-500">Last owner — protected</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </Card>

      {canManage ? (
        <Card>
          <h2 className="text-base font-semibold text-slate-900">Invite a teammate</h2>
          <p className="mt-1 text-sm text-slate-600">
            You&apos;ll get a copyable link to send them. They register/log in with
            the invited email and accept — no email is sent by SocialsHub yet.
          </p>
          <form action={inviteMemberAction} className="mt-4 grid gap-3 sm:grid-cols-[1fr_180px_auto] sm:items-end">
            <input type="hidden" name="workspaceId" value={workspace.id} />
            <div>
              <Label htmlFor="invite-email">Email</Label>
              <Input id="invite-email" name="email" type="email" required placeholder="teammate@example.com" />
            </div>
            <div>
              <Label htmlFor="invite-role">Role</Label>
              <select
                id="invite-role"
                name="role"
                defaultValue="editor"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm capitalize"
              >
                {ROLES.filter((r) => r !== "owner" || isOwner).map((r) => (
                  <option key={r} value={r}>
                    {r.replace("_", " ")}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit">Create invite link</Button>
          </form>
        </Card>
      ) : (
        <p className="text-sm text-slate-600">
          Only workspace owners and admins can invite or manage members.
        </p>
      )}

      {invites.length > 0 ? (
        <Card>
          <h2 className="text-base font-semibold text-slate-900">
            Pending invites ({invites.length})
          </h2>
          <ul className="mt-3 divide-y divide-slate-100">
            {invites.map((invite) => (
              <li key={invite.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">{invite.email}</p>
                  <p className="text-xs text-slate-500">
                    {invite.role.replace("_", " ")} · expires{" "}
                    {invite.expiresAt.toLocaleDateString("en-GB")}
                  </p>
                </div>
                {canManage ? (
                  <form action={revokeInviteAction}>
                    <input type="hidden" name="workspaceId" value={workspace.id} />
                    <input type="hidden" name="inviteId" value={invite.id} />
                    <Button type="submit" variant="secondary">Revoke</Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
