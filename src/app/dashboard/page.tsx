import Link from "next/link";
import { getActiveContext } from "@/lib/tenant";
import { Card } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const { user, workspace, client, membership } = await getActiveContext();

  if (!workspace) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Dashboard</h1>
        <Card>
          <p className="text-sm text-slate-600">
            You are not a member of any workspace yet. Ask a workspace owner to invite you,
            or register a new account to create one.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">
          {workspace.name}
          {client ? <span className="text-slate-400"> · {client.name}</span> : null}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Welcome back{user.name ? `, ${user.name}` : ""}. You are signed in as{" "}
          <span className="font-semibold">{membership?.role}</span> · timezone {workspace.timezone}.
        </p>
        {client?.tagline && (
          <p className="mt-2 text-base font-medium text-brand-800" lang="bn">
            {client.tagline}
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <p className="text-sm text-slate-500">Clients / brands</p>
          <p className="mt-1 text-3xl font-extrabold">{workspace.clients.length}</p>
          <Link href="/dashboard/clients" className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline">
            Manage clients →
          </Link>
        </Card>
        <Card>
          <p className="text-sm text-slate-500">Connected accounts</p>
          <p className="mt-1 text-3xl font-extrabold">0</p>
          <p className="mt-2 text-sm text-slate-500">Facebook + Instagram connection arrives in M2.</p>
        </Card>
        <Card>
          <p className="text-sm text-slate-500">Scheduled posts</p>
          <p className="mt-1 text-3xl font-extrabold">0</p>
          <p className="mt-2 text-sm text-slate-500">Composer in M3, scheduler in M4.</p>
        </Card>
      </div>

      <Card>
        <h2 className="text-lg font-bold">Your clients</h2>
        {workspace.clients.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">
            No clients yet.{" "}
            <Link href="/dashboard/clients" className="font-semibold text-brand-700 hover:underline">
              Add your first client
            </Link>
            .
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {workspace.clients.map((c) => (
              <li key={c.id} className="flex items-center justify-between py-3">
                <div>
                  <p className="font-semibold">{c.name}</p>
                  {c.tagline && (
                    <p className="text-sm text-slate-500" lang="bn">
                      {c.tagline}
                    </p>
                  )}
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    c.id === client?.id ? "bg-brand-100 text-brand-800" : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {c.id === client?.id ? "Active" : c.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
