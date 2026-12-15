import type { ReactNode } from "react";
import { signOut } from "@/lib/auth";
import { getActiveContext } from "@/lib/tenant";
import { DashboardShell } from "@/components/dashboard-shell";
import { WorkspaceClientSwitcher } from "@/components/switcher";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, memberships, membership, workspace, client } = await getActiveContext();

  return (
    <DashboardShell
      switcher={
        <>
          {workspace ? (
            <WorkspaceClientSwitcher
              key={`${workspace.id}:${client?.id ?? ""}`}
              workspaces={memberships.map((m) => ({ id: m.workspace.id, name: m.workspace.name }))}
              clients={workspace.clients.map((c) => ({ id: c.id, name: c.name }))}
              activeWorkspaceId={workspace.id}
              activeClientId={client?.id ?? null}
            />
          ) : (
            <p className="text-sm text-slate-500">No workspace yet.</p>
          )}
          {membership && (
            <p className="mt-2 px-1 text-xs text-slate-500">
              Your role: <span className="font-semibold text-slate-700">{membership.role}</span>
            </p>
          )}
        </>
      }
      userFooter={
        <>
          <p className="truncate px-1 text-sm font-semibold text-slate-800">{user.name ?? user.email}</p>
          <p className="truncate px-1 text-xs text-slate-400">{user.email}</p>
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/" });
            }}
          >
            <button
              type="submit"
              className="mt-3 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 shadow-sm transition hover:bg-slate-50 hover:text-slate-900"
            >
              Log out
            </button>
          </form>
        </>
      }
    >
      {children}
    </DashboardShell>
  );
}
