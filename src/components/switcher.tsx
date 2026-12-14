"use client";

import { useState, useTransition } from "react";
import { usePathname } from "next/navigation";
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
  const pathname = usePathname();
  const [workspaceId, setWorkspaceId] = useState(activeWorkspaceId);
  const [clientId, setClientId] = useState(activeClientId ?? "");
  const [pending, startTransition] = useTransition();

  const selectClass =
    "w-full rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white outline-none focus:border-brand-400 disabled:opacity-60";

  function onWorkspaceChange(next: string) {
    setWorkspaceId(next);
    const formData = new FormData();
    formData.set("workspaceId", next);
    formData.set("returnTo", pathname);
    startTransition(async () => {
      await switchWorkspace(formData);
    });
  }

  function onClientChange(next: string) {
    setClientId(next);
    const formData = new FormData();
    formData.set("clientId", next);
    formData.set("returnTo", pathname);
    startTransition(async () => {
      await switchClient(formData);
    });
  }

  return (
    <div className="space-y-2" aria-busy={pending}>
      <div>
        <label
          htmlFor="switcher-workspace"
          className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400"
        >
          Workspace
        </label>
        <select
          id="switcher-workspace"
          name="workspaceId"
          value={workspaceId}
          className={selectClass}
          disabled={pending}
          onChange={(e) => onWorkspaceChange(e.target.value)}
        >
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label
          htmlFor="switcher-client"
          className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400"
        >
          Client / brand
        </label>
        <select
          id="switcher-client"
          name="clientId"
          value={clientId}
          className={selectClass}
          onChange={(e) => onClientChange(e.target.value)}
          disabled={pending || clients.length === 0}
        >
          {clients.length === 0 && <option value="">No clients yet</option>}
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      {pending && <p className="px-1 text-xs text-slate-400">Switching… loading page details</p>}
    </div>
  );
}
