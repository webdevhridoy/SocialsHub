import Link from "next/link";
import { deletePost } from "@/lib/actions/post-actions";
import {
  deleteCaptionTemplate,
  saveCaptionTemplate,
} from "@/lib/actions/caption-template-actions";
import { prisma } from "@/lib/db";
import { EDITOR_ROLES, MANAGER_ROLES, getActiveContext } from "@/lib/tenant";
import {
  ComposerForm,
  type ComposerInitialPost,
} from "@/components/composer-form";
import { Button, Card, Input, Label, Textarea } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

function formatDate(date: Date | null, timezone: string): string {
  if (!date) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  }).format(date);
}

/** UTC Date -> datetime-local value in the given timezone. */
function toLocalInputValue(date: Date | null, timezone: string): string {
  if (!date) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour").padStart(2, "0")}:${get("minute")}`;
}

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-slate-200 text-slate-700",
  in_review: "bg-amber-100 text-amber-800",
  approved: "bg-teal-100 text-teal-800",
  scheduled: "bg-blue-100 text-blue-800",
  publishing: "bg-purple-100 text-purple-800",
  published: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-700",
  failed: "bg-red-100 text-red-700",
  cancelled: "bg-slate-200 text-slate-500",
  needs_reauthorization: "bg-amber-100 text-amber-800",
};

export default async function ComposerPage({
  searchParams,
}: {
  searchParams: Promise<{
    postId?: string;
    saved?: string;
    deleted?: string;
    templateId?: string;
    templateSaved?: string;
    error?: string;
  }>;
}) {
  const params = await searchParams;
  const { membership, workspace, client } = await getActiveContext();
  const canEdit = membership ? EDITOR_ROLES.includes(membership.role) : false;
  const canManage = membership ? MANAGER_ROLES.includes(membership.role) : false;
  const timezone = client?.timezone ?? workspace?.timezone ?? "Asia/Dhaka";

  const [accounts, media, posts, editing, templates] =
    workspace && client
      ? await Promise.all([
          prisma.socialAccount.findMany({
            where: {
              workspaceId: workspace.id,
              clientId: client.id,
              status: "connected",
            },
            orderBy: [{ platform: "asc" }, { name: "asc" }],
            select: { id: true, platform: true, name: true, username: true },
          }),
          prisma.media.findMany({
            where: { workspaceId: workspace.id, clientId: client.id },
            orderBy: { createdAt: "desc" },
            select: { id: true, url: true, type: true },
          }),
          prisma.post.findMany({
            where: { workspaceId: workspace.id, clientId: client.id },
            orderBy: { updatedAt: "desc" },
            take: 50,
            include: {
              client: { select: { name: true } },
              _count: { select: { destinations: true } },
            },
          }),
          params.postId
            ? prisma.post.findFirst({
                where: {
                  id: params.postId,
                  workspaceId: workspace.id,
                  clientId: client.id,
                },
                include: {
                  destinations: {
                    select: { socialAccountId: true, caption: true },
                  },
                  postMedia: {
                    orderBy: { sortOrder: "asc" },
                    select: { mediaId: true },
                  },
                },
              })
            : Promise.resolve(null),
          prisma.captionTemplate.findMany({
            where: { workspaceId: workspace.id, clientId: client.id },
            orderBy: { title: "asc" },
          }),
        ])
      : [[], [], [], null, []];

  const initial: ComposerInitialPost | null = editing
    ? {
        id: editing.id,
        title: editing.title,
        baseCaption: editing.baseCaption,
        firstComment: editing.firstComment ?? "",
        status: editing.status,
        scheduledAtLocal: toLocalInputValue(editing.scheduledAt, timezone),
        destinations: editing.destinations,
        mediaIds: editing.postMedia.map((m) => m.mediaId),
      }
    : null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Composer</h1>
        <p className="mt-1 text-sm text-slate-600">
          {client
            ? `Write once, adapt per platform for ${client.name} — পোস্ট তৈরি করুন।`
            : "Select a client to compose posts."}
        </p>
      </div>

      {params.saved ? (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          Post saved as <strong>{params.saved.replace(/_/g, " ")}</strong>.
          {params.saved === "scheduled"
            ? " It will publish automatically once the M4 worker is live."
            : ""}
        </p>
      ) : null}
      {params.deleted ? (
        <p className="rounded-lg bg-slate-100 px-4 py-3 text-sm text-slate-700" role="status">
          Post deleted.
        </p>
      ) : null}
      {params.error ? (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {params.error}
        </p>
      ) : null}
      {params.postId && !editing ? (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800" role="alert">
          That post was not found for the active client — showing a new post form.
        </p>
      ) : null}

      {client ? (
        <ComposerForm
          key={initial?.id ?? "new"}
          clientId={client.id}
          clientName={client.name}
          accounts={accounts}
          media={media}
          templates={templates}
          clientWebsite={client.website}
          clientWhatsapp={client.whatsapp}
          initial={initial}
          canEdit={canEdit}
          canManage={canManage}
        />
      ) : null}

      {client ? (
        <Card>
          <h2 className="text-base font-semibold text-slate-900">
            Caption templates — {client.name} ({templates.length})
          </h2>
          {params.templateSaved ? (
            <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Template saved.</p>
          ) : null}
          {templates.length > 0 ? (
            <ul className="mt-3 divide-y divide-slate-100">
              {templates.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{t.title}</p>
                    <p className="truncate text-xs text-slate-500">{t.body}</p>
                  </div>
                  {canEdit ? (
                    <div className="flex shrink-0 gap-2">
                      <Link href={`/dashboard/composer?templateId=${t.id}`}>
                        <Button type="button" variant="secondary" className="px-2 py-1 text-xs">Edit</Button>
                      </Link>
                      <form action={deleteCaptionTemplate}>
                        <input type="hidden" name="templateId" value={t.id} />
                        <Button type="submit" variant="secondary" className="px-2 py-1 text-xs">Delete</Button>
                      </form>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-slate-600">No templates yet — save a series caption below, apply it in one click above.</p>
          )}
          {canEdit ? (
            <form action={saveCaptionTemplate} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
              <input type="hidden" name="clientId" value={client.id} />
              {params.templateId ? <input type="hidden" name="templateId" value={params.templateId} /> : null}
              <div>
                <Label htmlFor="templateTitle">Template title</Label>
                <Input id="templateTitle" name="title" required defaultValue={templates.find((t) => t.id === params.templateId)?.title ?? ""} placeholder="e.g. Product offer — standard" />
              </div>
              <div>
                <Label htmlFor="templateBody">Caption body ({"{client}"} {"{website}"} {"{whatsapp}"} placeholders)</Label>
                <Textarea id="templateBody" name="body" rows={4} required defaultValue={templates.find((t) => t.id === params.templateId)?.body ?? ""} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="templateHashtags">Hashtags</Label>
                  <Input id="templateHashtags" name="hashtags" defaultValue={templates.find((t) => t.id === params.templateId)?.hashtags ?? ""} placeholder="#KrishiBazar" />
                </div>
                <div>
                  <Label htmlFor="templateFirstComment">First comment (optional)</Label>
                  <Input id="templateFirstComment" name="firstComment" defaultValue={templates.find((t) => t.id === params.templateId)?.firstComment ?? ""} />
                </div>
              </div>
              <Button type="submit">{params.templateId ? "Update template" : "Save template"}</Button>
            </form>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            Posts{client ? ` — ${client.name}` : ""} ({posts.length})
          </h2>
          {initial ? (
            <Link href="/dashboard/composer">
              <Button type="button" variant="secondary">
                + New post
              </Button>
            </Link>
          ) : null}
        </div>
        {posts.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">
            No posts yet for this client. Create your first draft above.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Title</th>
                  <th className="py-2 pr-3 font-semibold">Client</th>
                  <th className="py-2 pr-3 font-semibold">Destinations</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Scheduled ({timezone})</th>
                  <th className="py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {posts.map((post) => (
                  <tr key={post.id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-medium text-slate-900">
                      {post.title}
                    </td>
                    <td className="py-2 pr-3 text-slate-600">{post.client.name}</td>
                    <td className="py-2 pr-3 text-slate-600">
                      {post._count.destinations}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                          STATUS_STYLES[post.status] ?? STATUS_STYLES.draft
                        }`}
                      >
                        {post.status.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-slate-600">
                      {formatDate(post.scheduledAt, timezone)}
                    </td>
                    <td className="py-2">
                      <div className="flex gap-2">
                        <Link href={`/dashboard/composer?postId=${post.id}`}>
                          <Button type="button" variant="secondary" className="px-2 py-1 text-xs">
                            Edit
                          </Button>
                        </Link>
                        {canEdit ? (
                          <form action={deletePost}>
                            <input type="hidden" name="postId" value={post.id} />
                            <Button type="submit" variant="secondary" className="px-2 py-1 text-xs">
                              Delete
                            </Button>
                          </form>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
