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
    "w-full appearance-none rounded-[10px] border border-white/10 bg-white/[0.04] bg-[url('data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2212%22 height=%2212%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%2394a3b8%22 stroke-width=%222.4%22%3E%3Cpath d=%22m6 9 6 6 6-6%22/%3E%3C/svg%3E')] bg-[position:right_12px_center] bg-no-repeat px-3 py-[9px] pr-8 text-sm font-medium text-slate-100 outline-none transition hover:bg-white/[0.07] focus:border-blue-400/60 focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60 [&>option]:text-slate-900";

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
      <p className="px-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400/90">
        Client &amp; brand
      </p>
      <div>
        <label htmlFor="switcher-workspace" className="sr-only">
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
        <label htmlFor="switcher-client" className="sr-only">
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
      {pending && <p className="px-1 text-xs text-blue-300">Switching… loading page details</p>}
    </div>
  );
}
