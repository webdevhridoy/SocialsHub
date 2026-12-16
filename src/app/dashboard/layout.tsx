import type { ReactNode } from "react";
import { signOut } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getActiveContext } from "@/lib/tenant";
import { DashboardShell, type SearchItem } from "@/components/dashboard-shell";
import { WorkspaceClientSwitcher } from "@/components/switcher";

export const dynamic = "force-dynamic";

const PAGE_ITEMS: SearchItem[] = [
  { label: "Dashboard", href: "/dashboard", sub: "Overview" },
  { label: "Clients", href: "/dashboard/clients", sub: "Brands" },
  { label: "Calendar", href: "/dashboard/calendar", sub: "Schedule" },
  { label: "Composer", href: "/dashboard/composer", sub: "New post" },
  { label: "Media", href: "/dashboard/media", sub: "Library" },
  { label: "Inbox", href: "/dashboard/inbox", sub: "Comments" },
  { label: "Ads", href: "/dashboard/ads", sub: "Boost posts" },
  { label: "Analytics", href: "/dashboard/analytics", sub: "Reports" },
  { label: "AI Agent", href: "/dashboard/agent", sub: "Marketing agent" },
  { label: "Accounts", href: "/dashboard/accounts", sub: "Connected accounts" },
  { label: "Team", href: "/dashboard/team", sub: "Members" },
  { label: "Billing", href: "/dashboard/billing", sub: "Plan" },
  { label: "Audit log", href: "/dashboard/audit", sub: "Activity" },
  { label: "Settings", href: "/dashboard/settings", sub: "Workspace" },
];

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, memberships, membership, workspace, client } = await getActiveContext();

  const openComments = workspace
    ? await prisma.comment.count({
        where: { workspaceId: workspace.id, status: "open" },
      })
    : 0;

  const searchItems: SearchItem[] = [
    ...PAGE_ITEMS,
    ...(workspace?.clients.map((c) => ({
      label: c.name,
      href: "/dashboard/clients",
      sub: "Client / brand",
    })) ?? []),
  ];

  const displayName = user.name ?? user.email ?? "User";
  const initial = displayName.trim().charAt(0).toUpperCase() || "U";
  const roleLabel = membership
    ? membership.role.charAt(0).toUpperCase() + membership.role.slice(1)
    : "Member";

  return (
    <DashboardShell
      searchItems={searchItems}
      notificationCount={openComments}
      switcher={
        workspace ? (
          <WorkspaceClientSwitcher
            key={`${workspace.id}:${client?.id ?? ""}`}
            workspaces={memberships.map((m) => ({ id: m.workspace.id, name: m.workspace.name }))}
            clients={workspace.clients.map((c) => ({ id: c.id, name: c.name }))}
            activeWorkspaceId={workspace.id}
            activeClientId={client?.id ?? null}
          />
        ) : (
          <p className="px-2 text-sm text-slate-400">No workspace yet.</p>
        )
      }
      userFooter={
        <div className="flex items-center gap-3 px-1">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-slate-600 to-slate-800 text-sm font-bold text-white ring-1 ring-white/20">
            {initial}
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-sm font-semibold text-white">{displayName}</span>
            <span className="block truncate text-xs text-slate-400" title={user.email ?? undefined}>
              {roleLabel}
            </span>
          </span>
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/" });
            }}
          >
            <button
              type="submit"
              aria-label="Log out"
              title="Log out"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]" aria-hidden>
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <path d="m16 17 5-5-5-5M21 12H9" />
              </svg>
            </button>
          </form>
        </div>
      }
    >
      {children}
    </DashboardShell>
  );
}
