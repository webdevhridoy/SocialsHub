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
              destinations: {
                select: { socialAccount: { select: { platform: true } } },
              },
              postMedia: {
                orderBy: { sortOrder: "asc" },
                take: 1,
                select: { media: { select: { url: true, type: true } } },
              },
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
    <div className="mx-auto max-w-[1280px] space-y-5">
      <div>
        <Link href="#recent-posts" className="text-sm font-medium text-slate-500 transition hover:text-blue-700">
          ‹ Back to Posts
        </Link>
        <h1 className="mt-1 text-[28px] font-extrabold tracking-tight text-slate-900">
          Composer{client ? ` – ${client.name}` : ""}
        </h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Create, schedule and <span className="font-semibold text-blue-600">publish content</span> across your social media channels.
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
          timezone={timezone}
        />
      ) : null}

      {client ? (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600" aria-hidden>▦</span>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Caption templates — {client.name} ({templates.length})
                </h2>
                <p className="text-sm text-slate-500">Save reusable caption formats for this client.</p>
              </div>
            </div>
            {canEdit ? (
              <a href="#template-form" className="rounded-full border border-blue-100 bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-sm transition hover:bg-blue-50">
                + Add template
              </a>
            ) : null}
          </div>
          {params.templateSaved ? (
            <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Template saved.</p>
          ) : null}
          {templates.length > 0 ? (
            <ul className="mt-4 grid gap-3 md:grid-cols-3">
              {templates.map((t) => (
                <li key={t.id} className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50/50 p-4">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600" aria-hidden>🌿</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-900">{t.title}</p>
                    <p className="truncate text-xs text-slate-500">{t.body}</p>
                    {canEdit ? (
                      <div className="mt-2 flex gap-2">
                        <Link href={`/dashboard/composer?templateId=${t.id}#template-form`} className="text-xs font-semibold text-blue-700 hover:underline">Edit</Link>
                        <form action={deleteCaptionTemplate}>
                          <input type="hidden" name="templateId" value={t.id} />
                          <button type="submit" className="text-xs font-semibold text-red-600 hover:underline">Delete</button>
                        </form>
                      </div>
                    ) : null}
                  </div>
                  <span className="text-slate-400" aria-hidden>···</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-slate-600">No templates yet — save a series caption below, apply it in one click above.</p>
          )}
          {canEdit ? (
            <details id="template-form" open={!!params.templateId} className="mt-4 border-t border-slate-100 pt-4">
              <summary className="cursor-pointer text-sm font-semibold text-blue-700">
                {params.templateId ? "Edit template" : "Add a template"}
              </summary>
              <form action={saveCaptionTemplate} className="mt-3 space-y-3">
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
            </details>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <div id="recent-posts" className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600" aria-hidden>▦</span>
            <h2 className="text-base font-bold text-slate-900">
              Recent posts{client ? ` — ${client.name}` : ""} ({posts.length})
            </h2>
          </div>
          {initial ? (
            <Link href="/dashboard/composer">
              <Button type="button" variant="secondary">+ New post</Button>
            </Link>
          ) : null}
        </div>
        {posts.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">No posts yet for this client. Create your first draft above.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-3 font-semibold">Title</th>
                  <th className="py-2 pr-3 font-semibold">Destinations</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Scheduled ({timezone})</th>
                  <th className="py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {posts.map((post) => (
                  <tr key={post.id} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3">
                      <span className="flex items-center gap-3">
                        {post.postMedia[0]?.media.type === "image" ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={post.postMedia[0].media.url} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                        ) : (
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400" aria-hidden>▣</span>
                        )}
                        <span className="font-medium text-slate-900">{post.title}</span>
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="flex gap-1">
                        {post.destinations.length === 0 ? <span className="text-slate-400">—</span> : null}
                        {post.destinations.map((d, i) => (
                          <span key={i} title={d.socialAccount.platform}
                            className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-extrabold text-white ${d.socialAccount.platform === "facebook" ? "bg-blue-600" : "bg-gradient-to-tr from-amber-500 via-pink-600 to-purple-600"}`}>
                            {d.socialAccount.platform === "facebook" ? "f" : "◎"}
                          </span>
                        ))}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLES[post.status] ?? STATUS_STYLES.draft}`}>
                        {post.status.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600">{formatDate(post.scheduledAt, timezone)}</td>
                    <td className="py-2.5">
                      <div className="flex items-center gap-2">
                        <Link href={`/dashboard/composer?postId=${post.id}`}>
                          <Button type="button" variant="secondary" className="px-3 py-1 text-xs">✎ Edit</Button>
                        </Link>
                        {canEdit ? (
                          <form action={deletePost}>
                            <input type="hidden" name="postId" value={post.id} />
                            <Button type="submit" variant="secondary" className="px-2 py-1 text-xs" aria-label={`Delete ${post.title}`}>···</Button>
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
