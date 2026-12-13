import type { ReactNode } from "react";
import { signOut } from "@/lib/auth";
import { getActiveContext } from "@/lib/tenant";
import { SidebarNav } from "@/components/sidebar";
import { WorkspaceClientSwitcher } from "@/components/switcher";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, memberships, membership, workspace, client } = await getActiveContext();

  return (
    <div className="flex min-h-screen">
      <aside className="flex w-64 shrink-0 flex-col bg-slate-900 px-4 py-5 text-white">
        <div className="flex items-center gap-2 px-1">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-lg font-extrabold">
            S
          </span>
          <span className="text-lg font-bold">SocialsHub</span>
        </div>

        <div className="mt-6">
          {workspace ? (
            <WorkspaceClientSwitcher
              workspaces={memberships.map((m) => ({ id: m.workspace.id, name: m.workspace.name }))}
              clients={workspace.clients.map((c) => ({ id: c.id, name: c.name }))}
              activeWorkspaceId={workspace.id}
              activeClientId={client?.id ?? null}
            />
          ) : (
            <p className="text-sm text-slate-400">No workspace yet.</p>
          )}
          {membership && (
            <p className="mt-2 px-1 text-xs text-slate-400">
              Your role: <span className="font-semibold text-slate-200">{membership.role}</span>
            </p>
          )}
        </div>

        <SidebarNav />

        <div className="mt-auto border-t border-slate-800 pt-4">
          <p className="truncate px-1 text-sm font-medium">{user.name ?? user.email}</p>
          <p className="truncate px-1 text-xs text-slate-400">{user.email}</p>
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/" });
            }}
          >
            <button
              type="submit"
              className="mt-3 w-full rounded-lg border border-slate-700 px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800"
            >
              Log out
            </button>
          </form>
        </div>
      </aside>

      <main className="min-w-0 flex-1 px-6 py-6 lg:px-10">{children}</main>
    </div>
  );
}
