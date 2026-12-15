import Link from "next/link";
import { prisma } from "@/lib/db";
import { MANAGER_ROLES, getActiveContext } from "@/lib/tenant";
import { Card } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

const PREFIXES = [
  { value: "", label: "All" },
  { value: "publish", label: "Publishing" },
  { value: "ai_", label: "AI agent" },
  { value: "ads", label: "Ads" },
  { value: "batch_", label: "Batch approval" },
  { value: "team_", label: "Team" },
  { value: "billing_", label: "Billing" },
  { value: "comment", label: "Comments" },
];

/**
 * Audit log viewer (M10): JobLog entries for the active workspace
 * (matched via metadata.workspaceId, written by every mutation),
 * manager+ only, filterable by action-type prefix.
 */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string }>;
}) {
  const params = await searchParams;
  const { workspace, membership } = await getActiveContext();
  if (!workspace || !membership) {
    return <p className="text-sm text-slate-600">No workspace selected.</p>;
  }
  if (!MANAGER_ROLES.includes(membership.role)) {
    return (
      <p className="text-sm text-slate-600">
        The audit log is visible to workspace owners, admins and managers.
      </p>
    );
  }
  const prefix = PREFIXES.some((p) => p.value === params.type) ? (params.type ?? "") : "";

  const logs = await prisma.jobLog.findMany({
    where: {
      metadata: { path: ["workspaceId"], equals: workspace.id },
      ...(prefix ? { type: { startsWith: prefix } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Audit log</h1>
        <p className="mt-1 text-sm text-slate-600">
          Every publish, AI, ads, team and billing action in {workspace.name} —
          newest first, latest 100.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {PREFIXES.map((p) => (
          <Link
            key={p.value || "all"}
            href={p.value ? `/dashboard/audit?type=${p.value}` : "/dashboard/audit"}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              prefix === p.value
                ? "bg-brand-600 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            {p.label}
          </Link>
        ))}
      </div>

      <Card>
        {logs.length === 0 ? (
          <p className="text-sm text-slate-600">
            No audit entries yet for this filter. Actions like publishing, batch
            approval, AI plans, invites and plan changes will appear here.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {logs.map((log) => (
              <li key={log.id} className="py-3">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                    {log.type}
                  </span>
                  <span className="text-xs font-semibold capitalize text-slate-500">
                    {log.status}
                  </span>
                  <span className="text-xs text-slate-400">
                    {log.createdAt.toLocaleString("en-GB", {
                      timeZone: workspace.timezone,
                    })}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-700">{log.message}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
