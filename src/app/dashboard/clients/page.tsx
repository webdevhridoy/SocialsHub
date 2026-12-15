import Link from "next/link";
import { createClient, updateClient } from "@/lib/actions/workspace-actions";
import { MANAGER_ROLES, getActiveContext, getClientForUser } from "@/lib/tenant";
import { Button, Card, FieldError, Input, Label, Textarea } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

type ClientFormValues = {
  name: string;
  tagline: string;
  website: string;
  whatsapp: string;
  voice: string;
  audience: string;
  language: string;
  guidelines: string;
  queueTimes: string;
};

function ClientFields({ values }: { values?: Partial<ClientFormValues> }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <Label htmlFor="name">Client / brand name *</Label>
        <Input id="name" name="name" required defaultValue={values?.name ?? ""} />
      </div>
      <div>
        <Label htmlFor="tagline">Tagline (Bangla welcome)</Label>
        <Input id="tagline" name="tagline" defaultValue={values?.tagline ?? ""} placeholder="কৃষকের পাশে, প্রতিদিন" />
      </div>
      <div>
        <Label htmlFor="website">Website</Label>
        <Input id="website" name="website" defaultValue={values?.website ?? ""} placeholder="https://…" />
      </div>
      <div>
        <Label htmlFor="whatsapp">WhatsApp</Label>
        <Input id="whatsapp" name="whatsapp" defaultValue={values?.whatsapp ?? ""} placeholder="+8801…" />
      </div>
      <div>
        <Label htmlFor="language">Content language</Label>
        <Input id="language" name="language" defaultValue={values?.language ?? "bn"} />
      </div>
      <div>
        <Label htmlFor="audience">Audience</Label>
        <Input id="audience" name="audience" defaultValue={values?.audience ?? ""} />
      </div>
      <div>
        <Label htmlFor="queueTimes">Posting queue times (HH:mm, comma-separated)</Label>
        <Input id="queueTimes" name="queueTimes" defaultValue={values?.queueTimes ?? "11:00, 19:00"} placeholder="11:00, 19:00" />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="voice">Brand voice</Label>
        <Textarea id="voice" name="voice" rows={2} defaultValue={values?.voice ?? ""} />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="guidelines">Guidelines</Label>
        <Textarea id="guidelines" name="guidelines" rows={3} defaultValue={values?.guidelines ?? ""} />
      </div>
    </div>
  );
}

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; error?: string; saved?: string }>;
}) {
  const { error, saved, edit } = await searchParams;
  const { user, workspace, membership } = await getActiveContext();

  if (!workspace || !membership) {
    return <p className="text-sm text-slate-600">No workspace selected.</p>;
  }

  const canManage = MANAGER_ROLES.includes(membership.role);
  const editing = edit ? await getClientForUser(user.id, edit) : null;
  const editingInWorkspace = editing && editing.workspaceId === workspace.id ? editing : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Clients</h1>
        <p className="mt-1 text-sm text-slate-600">
          Brands managed inside <span className="font-semibold">{workspace.name}</span>. Social
          accounts connect to a client in M2.
        </p>
      </div>

      <FieldError message={error} />
      {saved && (
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">Saved.</p>
      )}

      <Card>
        {workspace.clients.length === 0 ? (
          <p className="text-sm text-slate-600">No clients yet — add your first one below.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {workspace.clients.map((c) => (
              <li key={c.id} className="flex items-center justify-between py-3">
                <div>
                  <p className="font-semibold">{c.name}</p>
                  {c.tagline && (
                    <p className="text-sm text-slate-500" lang="bn">
                      {c.tagline}
                    </p>
                  )}
                  <p className="text-xs text-slate-400">
                    {c.website ?? "No website"} · {c.whatsapp ?? "No WhatsApp"} · queue {c.queueTimes.join(", ")} · {c.status}
                  </p>
                </div>
                {canManage && (
                  <Link
                    href={`/dashboard/clients?edit=${c.id}`}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Edit
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {canManage ? (
        <Card>
          <h2 className="mb-4 text-lg font-bold">
            {editingInWorkspace ? `Edit ${editingInWorkspace.name}` : "Add a client"}
          </h2>
          {editingInWorkspace ? (
            <form action={updateClient} className="space-y-4">
              <input type="hidden" name="clientId" value={editingInWorkspace.id} />
              <ClientFields
                values={{
                  name: editingInWorkspace.name,
                  tagline: editingInWorkspace.tagline ?? "",
                  website: editingInWorkspace.website ?? "",
                  whatsapp: editingInWorkspace.whatsapp ?? "",
                  voice: editingInWorkspace.brandProfile?.voice ?? "",
                  audience: editingInWorkspace.brandProfile?.audience ?? "",
                  language: editingInWorkspace.brandProfile?.language ?? "bn",
                  guidelines: editingInWorkspace.brandProfile?.guidelines ?? "",
                  queueTimes: editingInWorkspace.queueTimes.join(", "),
                }}
              />
              <div className="flex gap-3">
                <Button type="submit">Save changes</Button>
                <Link
                  href="/dashboard/clients"
                  className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Cancel
                </Link>
              </div>
            </form>
          ) : (
            <form action={createClient} className="space-y-4">
              <input type="hidden" name="workspaceId" value={workspace.id} />
              <ClientFields />
              <Button type="submit">Add client</Button>
            </form>
          )}
        </Card>
      ) : (
        <p className="text-sm text-slate-500">
          Your role ({membership.role}) can view clients but not add or edit them.
        </p>
      )}
    </div>
  );
}
