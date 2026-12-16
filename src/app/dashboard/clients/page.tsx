import Link from "next/link";
import { createClient, updateClient } from "@/lib/actions/workspace-actions";
import { MANAGER_ROLES, getActiveContext, getClientForUser } from "@/lib/tenant";
import { Badge, Button, Card, FieldError, Input, Label, Textarea } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

type ClientFormValues = {
  name: string; tagline: string; website: string; whatsapp: string;
  voice: string; audience: string; language: string; guidelines: string; queueTimes: string;
};

const selectClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-100";

function ClientFields({ values }: { values?: Partial<ClientFormValues> }) {
  return (
    <div className="grid gap-x-6 gap-y-4 lg:grid-cols-2">
      <div className="space-y-4">
        <div>
          <Label htmlFor="name">Client / brand name *</Label>
          <Input id="name" name="name" required defaultValue={values?.name ?? ""} placeholder="Enter client or brand name…" />
        </div>
        <div>
          <Label htmlFor="website">Website</Label>
          <Input id="website" name="website" defaultValue={values?.website ?? ""} placeholder="https://…" />
        </div>
        <div>
          <Label htmlFor="language">Content language</Label>
          <select id="language" name="language" defaultValue={values?.language ?? "bn"} className={selectClass}>
            <option value="bn">bn&nbsp;&nbsp;Bengali</option>
            <option value="en">en&nbsp;&nbsp;English</option>
            <option value="bn-en">bn-en&nbsp;&nbsp;Bangla + English</option>
          </select>
        </div>
        <div>
          <Label htmlFor="queueTimes">Posting queue times (HH:mm, comma-separated)</Label>
          <Input id="queueTimes" name="queueTimes" defaultValue={values?.queueTimes ?? "11:00, 19:00"} placeholder="11:00, 19:00" />
        </div>
        <div>
          <Label htmlFor="voice">Brand voice</Label>
          <Input id="voice" name="voice" defaultValue={values?.voice ?? ""} placeholder="e.g. Friendly, Professional, Modern…" />
        </div>
      </div>
      <div className="space-y-4">
        <div>
          <Label htmlFor="tagline">Tagline (Bangla welcome)</Label>
          <Input id="tagline" name="tagline" defaultValue={values?.tagline ?? ""} placeholder="আপনার ব্র্যান্ডের ট্যাগলাইন লিখুন…" lang="bn" />
        </div>
        <div>
          <Label htmlFor="whatsapp">WhatsApp</Label>
          <Input id="whatsapp" name="whatsapp" defaultValue={values?.whatsapp ?? ""} placeholder="+8801XXXXXXXXX" />
        </div>
        <div>
          <Label htmlFor="audience">Audience</Label>
          <Input id="audience" name="audience" defaultValue={values?.audience ?? ""} placeholder="Select audience" />
        </div>
        <div>
          <Label htmlFor="guidelines">Guidelines</Label>
          <Textarea id="guidelines" name="guidelines" rows={4} defaultValue={values?.guidelines ?? ""} placeholder="Brand guidelines, do's and don'ts…" />
        </div>
      </div>
    </div>
  );
}

/** Colored icon avatar per brand (keyword-matched, initial fallback). Decorative only. */
function BrandAvatar({ name }: { name: string }) {
  const n = name.toLowerCase();
  const conf =
    /krishi|farm|agri/.test(n) ? { bg: "bg-emerald-100 text-emerald-600", d: "M12 3C7 7 5 11 5 15a7 7 0 0 0 14 0c0-4-2-8-7-12zm0 18v-8" } :
    /ride|car|travel/.test(n) ? { bg: "bg-sky-100 text-sky-600", d: "M5 16l1.5-6A2 2 0 0 1 8.4 8.5h7.2a2 2 0 0 1 1.9 1.5L19 16M5 16h14M5 16v3m14-3v3M7.5 13h.01M16.5 13h.01" } :
    /mart|shop|store/.test(n) ? { bg: "bg-pink-100 text-pink-600", d: "M6 8h12l-1 12H7L6 8zm3 0a3 3 0 0 1 6 0" } :
    /tasty|food|club|restaurant/.test(n) ? { bg: "bg-orange-100 text-orange-500", d: "M7 3v8M5 3v4a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 0-3 3-3 6 0 2 1 3 3 3v9" } :
    /turf|sport|football/.test(n) ? { bg: "bg-green-100 text-green-600", d: "M4 20c0-6 2-10 4-13 0 5 1 8 2 10 1-6 3-10 6-13 0 6 1 11 4 16" } :
    { bg: "bg-violet-100 text-violet-600", d: "" };
  return (
    <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${conf.bg}`} aria-hidden>
      {conf.d ? (
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={conf.d} /></svg>
      ) : (
        <span className="text-base font-extrabold">{name.trim().charAt(0).toUpperCase() || "?"}</span>
      )}
    </span>
  );
}

const ico = "h-4 w-4 shrink-0 text-slate-400";
function GlobeIcon() { return <svg viewBox="0 0 24 24" className={ico} fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z" /></svg>; }
function PhoneIcon() { return <svg viewBox="0 0 24 24" className={ico} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></svg>; }
function ClockIcon() { return <svg viewBox="0 0 24 24" className={ico} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>; }
function PencilIcon() { return <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M17 3a2.8 2.8 0 1 1 4 4L8 20l-5 1 1-5L17 3z" /></svg>; }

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
      <div className="flex items-start gap-4">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-blue-100 text-blue-600" aria-hidden>
          <svg viewBox="0 0 24 24" className="h-8 w-8" fill="currentColor"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.4 3.4-5 6.5-5s5.7 1.6 6.5 5z" /><circle cx="17" cy="9" r="2.8" opacity=".65" /><path d="M16.5 15.2c2.6.2 4.4 1.7 5 4.8h-4.2c-.3-2-1-3.6-2.3-4.6.5-.1 1-.2 1.5-.2z" opacity=".65" /></svg>
        </span>
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">Clients</h1>
          <p className="mt-1 text-sm text-slate-600">
            Brands managed inside <span className="font-semibold text-slate-800">{workspace.name}</span>. Social
            accounts connect to a client.
          </p>
        </div>
      </div>

      <FieldError message={error} />
      {saved && <p className="rounded-xl bg-brand-50 px-3 py-2 text-sm text-brand-800">Saved.</p>}

      <Card className="!p-2 sm:!p-3">
        {workspace.clients.length === 0 ? (
          <p className="p-3 text-sm text-slate-600">No clients yet — add your first one below.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {workspace.clients.map((c) => (
              <li key={c.id} className="grid items-center gap-x-4 gap-y-2 px-3 py-3.5 md:grid-cols-[minmax(220px,1.4fr)_1fr_auto_auto_auto] xl:grid-cols-[minmax(240px,1.3fr)_1fr_1fr_auto_auto_auto]">
                <div className="flex min-w-0 items-center gap-3">
                  <BrandAvatar name={c.name} />
                  <div className="min-w-0">
                    <p className="truncate font-bold text-slate-900">{c.name}</p>
                    {c.tagline && <p className="truncate text-sm text-slate-500" lang="bn">{c.tagline}</p>}
                  </div>
                </div>
                <p className="flex items-center gap-2 text-sm text-slate-600 md:border-l md:border-slate-100 md:pl-4">
                  <GlobeIcon />
                  {c.website ? (
                    <a href={c.website} target="_blank" rel="noreferrer" className="truncate text-brand-700 hover:underline">{c.website}</a>
                  ) : <span className="text-slate-400">No website</span>}
                </p>
                <p className="flex items-center gap-2 text-sm text-slate-600 max-xl:hidden xl:border-l xl:border-slate-100 xl:pl-4">
                  <PhoneIcon />
                  {c.whatsapp ?? <span className="text-slate-400">No WhatsApp</span>}
                </p>
                <p className="flex items-center gap-2 whitespace-nowrap text-sm text-slate-600 md:border-l md:border-slate-100 md:pl-4">
                  <ClockIcon /> Queue: {c.queueTimes.join(", ")}
                </p>
                <Badge tone={c.status === "active" ? "green" : "slate"} className="justify-self-start !px-3 !py-1 capitalize">
                  <span className={`h-1.5 w-1.5 rounded-full ${c.status === "active" ? "bg-emerald-500" : "bg-slate-400"}`} />
                  {c.status}
                </Badge>
                {canManage ? (
                  <Link href={`/dashboard/clients?edit=${c.id}`} className="inline-flex items-center gap-1.5 justify-self-start rounded-full border border-slate-200 bg-white px-4 py-1.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-brand-300 hover:text-brand-700">
                    <PencilIcon /> Edit
                  </Link>
                ) : <span />}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {canManage ? (
        <Card>
          <h2 className="mb-5 flex items-center gap-2.5 text-lg font-extrabold text-slate-900">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-base font-bold text-white" aria-hidden>{editingInWorkspace ? "✎" : "+"}</span>
            {editingInWorkspace ? `Edit ${editingInWorkspace.name}` : "Add a client"}
          </h2>
          {editingInWorkspace ? (
            <form action={updateClient} className="space-y-5">
              <input type="hidden" name="clientId" value={editingInWorkspace.id} />
              <ClientFields values={{
                name: editingInWorkspace.name,
                tagline: editingInWorkspace.tagline ?? "",
                website: editingInWorkspace.website ?? "",
                whatsapp: editingInWorkspace.whatsapp ?? "",
                voice: editingInWorkspace.brandProfile?.voice ?? "",
                audience: editingInWorkspace.brandProfile?.audience ?? "",
                language: editingInWorkspace.brandProfile?.language ?? "bn",
                guidelines: editingInWorkspace.brandProfile?.guidelines ?? "",
                queueTimes: editingInWorkspace.queueTimes.join(", "),
              }} />
              <div className="flex gap-3">
                <Button type="submit" className="!rounded-full !px-5">Save changes</Button>
                <Link href="/dashboard/clients" className="inline-flex items-center rounded-full border border-slate-300 bg-white px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Cancel</Link>
              </div>
            </form>
          ) : (
            <form action={createClient} className="space-y-5">
              <input type="hidden" name="workspaceId" value={workspace.id} />
              <ClientFields />
              <Button type="submit" className="!rounded-full !px-5">+ Add client</Button>
            </form>
          )}
        </Card>
      ) : (
        <p className="text-sm text-slate-500">Your role ({membership.role}) can view clients but not add or edit them.</p>
      )}
    </div>
  );
}
