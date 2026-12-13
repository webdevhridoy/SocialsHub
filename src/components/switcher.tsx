"use client";

import { switchClient, switchWorkspace } from "@/lib/actions/workspace-actions";

type WorkspaceOption = { id: string; name: string };
type ClientOption = { id: string; name: string };

export function WorkspaceClientSwitcher({
  workspaces,
  clients,
  activeWorkspaceId,
  activeClientId,
}: {
  workspaces: WorkspaceOption[];
  clients: ClientOption[];
  activeWorkspaceId: string;
  activeClientId: string | null;
}) {
  const selectClass =
    "w-full rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white outline-none focus:border-brand-400";
  return (
    <div className="space-y-2">
      <form action={switchWorkspace}>
        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">
          Workspace
        </label>
        <select
          name="workspaceId"
          defaultValue={activeWorkspaceId}
          className={selectClass}
          onChange={(e) => e.currentTarget.form?.requestSubmit()}
        >
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </form>
      <form action={switchClient}>
        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">
          Client / brand
        </label>
        <select
          name="clientId"
          defaultValue={activeClientId ?? ""}
          className={selectClass}
          onChange={(e) => e.currentTarget.form?.requestSubmit()}
          disabled={clients.length === 0}
        >
          {clients.length === 0 && <option value="">No clients yet</option>}
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </form>
    </div>
  );
}
