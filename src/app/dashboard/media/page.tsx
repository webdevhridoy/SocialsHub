import { deleteMedia, uploadMedia } from "@/lib/actions/media-actions";
import { prisma } from "@/lib/db";
import { getStorageBackend } from "@/lib/storage";
import { EDITOR_ROLES, getActiveContext } from "@/lib/tenant";
import { Button, Card, Input, Label } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  }).format(date);
}

export default async function MediaPage({
  searchParams,
}: {
  searchParams: Promise<{ uploaded?: string; deleted?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { membership, workspace, client } = await getActiveContext();
  const canEdit = membership ? EDITOR_ROLES.includes(membership.role) : false;
  const storageBackend = getStorageBackend();
  const timezone = client?.timezone ?? workspace?.timezone ?? "Asia/Dhaka";

  const media =
    workspace && client
      ? await prisma.media.findMany({
          where: { workspaceId: workspace.id, clientId: client.id },
          orderBy: { createdAt: "desc" },
        })
      : [];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Media library</h1>
        <p className="mt-1 text-sm text-slate-600">
          {client
            ? `Images and videos for ${client.name} — মিডিয়া লাইব্রেরি।`
            : "Select a client to manage its media."}
        </p>
      </div>

      {params.uploaded ? (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          Media uploaded. 🎉
        </p>
      ) : null}
      {params.deleted ? (
        <p className="rounded-lg bg-slate-100 px-4 py-3 text-sm text-slate-700" role="status">
          Media deleted.
        </p>
      ) : null}
      {params.error ? (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {params.error}
        </p>
      ) : null}

      {storageBackend === "local-dev" ? (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">
          ⚠️ No production storage is configured — uploads are saved to local{" "}
          <code className="rounded bg-amber-100 px-1 text-xs">public/uploads</code>{" "}
          (dev only, lost on redeploy). Connect a Vercel Blob store
          (<code className="rounded bg-amber-100 px-1 text-xs">
            BLOB_READ_WRITE_TOKEN
          </code>) or set{" "}
          <code className="rounded bg-amber-100 px-1 text-xs">SUPABASE_URL</code> and{" "}
          <code className="rounded bg-amber-100 px-1 text-xs">
            SUPABASE_SERVICE_ROLE_KEY
          </code>{" "}
          for production storage.
        </p>
      ) : null}

      {client && canEdit ? (
        <Card>
          <h2 className="text-base font-semibold text-slate-900">Upload media</h2>
          <form action={uploadMedia} className="mt-4 flex flex-wrap items-end gap-3">
            <input type="hidden" name="clientId" value={client.id} />
            <div className="min-w-0 flex-1 sm:min-w-64">
              <Label htmlFor="file">
                Image (JPEG/PNG/WebP/GIF, max 10 MB) or video (MP4/MOV/WebM, max 100 MB)
              </Label>
              <Input
                id="file"
                name="file"
                type="file"
                required
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
              />
            </div>
            <Button type="submit">Upload</Button>
          </form>
        </Card>
      ) : null}

      <Card>
        <h2 className="text-base font-semibold text-slate-900">
          Library{client ? ` — ${client.name}` : ""} ({media.length})
        </h2>
        {media.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">
            No media yet for this client. Upload product photos or videos above,
            then pick them in the Composer.
          </p>
        ) : (
          <ul className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {media.map((item) => (
              <li
                key={item.id}
                className="overflow-hidden rounded-xl border border-slate-200"
              >
                {item.type === "image" ? (
                  // Plain img: media may be local dev uploads or Supabase URLs.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.url}
                    alt=""
                    className="aspect-square w-full object-cover"
                  />
                ) : (
                  <video
                    src={item.url}
                    controls
                    className="aspect-square w-full bg-black object-cover"
                  />
                )}
                <div className="space-y-1 p-3">
                  <p className="text-xs font-semibold capitalize text-slate-800">
                    {item.type} · {formatSize(item.sizeBytes)}
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatDate(item.createdAt, timezone)}
                  </p>
                  {canEdit ? (
                    <form action={deleteMedia}>
                      <input type="hidden" name="mediaId" value={item.id} />
                      <Button type="submit" variant="secondary" className="mt-1 px-2 py-1 text-xs">
                        Delete
                      </Button>
                    </form>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
