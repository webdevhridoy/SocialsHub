import { updateWorkspace } from "@/lib/actions/workspace-actions";
import { getActiveContext } from "@/lib/tenant";
import { prisma } from "@/lib/db";
import { Button, Card, FieldError, Input, Label } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

const TIMEZONES = ["Asia/Dhaka", "Asia/Kolkata", "Asia/Dubai", "Europe/London", "America/New_York", "UTC"];

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { error, saved } = await searchParams;
  const { workspace, membership } = await getActiveContext();

  if (!workspace || !membership) {
    return <p className="text-sm text-slate-600">No workspace selected.</p>;
  }

  const canEdit = membership.role === "owner" || membership.role === "admin";
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: workspace.id },
    include: { user: { select: { name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Workspace settings</h1>
        <p className="mt-1 text-sm text-slate-600">
          {workspace.name} · {workspace.type} · slug <code>{workspace.slug}</code>
        </p>
      </div>

      <FieldError message={error} />
      {saved && <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">Saved.</p>}

      <Card>
        <h2 className="mb-4 text-lg font-bold">General</h2>
        <form action={updateWorkspace} className="max-w-lg space-y-4">
          <input type="hidden" name="workspaceId" value={workspace.id} />
          <div>
            <Label htmlFor="name">Workspace name</Label>
            <Input id="name" name="name" required defaultValue={workspace.name} disabled={!canEdit} />
          </div>
          <div>
            <Label htmlFor="timezone">Timezone</Label>
            <select
              id="timezone"
              name="timezone"
              defaultValue={workspace.timezone}
              disabled={!canEdit}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"
            >
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              Times are stored in UTC and displayed in this timezone.
            </p>
          </div>
          {canEdit ? (
            <Button type="submit">Save settings</Button>
          ) : (
            <p className="text-sm text-slate-500">Only owners and admins can change these settings.</p>
          )}
        </form>
      </Card>

      <Card>
        <h2 className="mb-2 text-lg font-bold">Team</h2>
        <p className="mb-3 text-sm text-slate-600">
          Invitations arrive in a later milestone; current members are listed below.
        </p>
        <ul className="divide-y divide-slate-100">
          {members.map((m) => (
            <li key={m.id} className="flex items-center justify-between py-3">
              <div>
                <p className="font-semibold">{m.user.name ?? m.user.email}</p>
                <p className="text-sm text-slate-500">{m.user.email}</p>
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                {m.role}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
