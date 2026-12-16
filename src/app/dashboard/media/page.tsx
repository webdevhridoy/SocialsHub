import { deleteMedia, uploadMedia } from "@/lib/actions/media-actions";
import { prisma } from "@/lib/db";
import { getStorageBackend } from "@/lib/storage";
import { EDITOR_ROLES, getActiveContext } from "@/lib/tenant";
import { MediaLibrary } from "@/components/media-library";

export const dynamic = "force-dynamic";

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

  const items = media.map((m) => ({
    id: m.id,
    url: m.url,
    type: m.type as "image" | "video",
    mimeType: m.mimeType,
    sizeBytes: m.sizeBytes,
    createdAt: m.createdAt.toISOString(),
    // Original filename isn't stored; the storage key's file part is real.
    filename: m.storageKey.split("/").pop() || m.url.split("/").pop() || m.id,
  }));

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white shadow">
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5h16v14H4zM4 15l5-5 4 4 3-3 4 4M9 9h.01" /></svg>
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
            Media Library{client ? ` – ${client.name}` : ""}
          </h1>
          <p className="mt-0.5 text-sm text-slate-600">
            {client
              ? `Images and videos for ${client.name} — মিডিয়া লাইব্রেরি`
              : "Select a client to manage its media."}
          </p>
        </div>
        {client && canEdit ? (
          <label
            htmlFor="media-file"
            className="cursor-pointer rounded-full bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow transition hover:bg-blue-500"
          >
            + Upload Media
          </label>
        ) : null}
      </div>

      {params.uploaded ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">Media uploaded. 🎉</p>
      ) : null}
      {params.deleted ? (
        <p className="rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-700" role="status">Media deleted.</p>
      ) : null}
      {params.error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{params.error}</p>
      ) : null}
      {storageBackend === "local-dev" ? (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">
          ⚠️ No production storage is configured — uploads are saved locally (dev only, lost on redeploy).
          Connect a Vercel Blob store (<code className="rounded bg-amber-100 px-1 text-xs">BLOB_READ_WRITE_TOKEN</code>) for production storage.
        </p>
      ) : null}

      <MediaLibrary
        items={items}
        clientId={client?.id ?? null}
        canEdit={canEdit}
        timezone={timezone}
        uploadAction={uploadMedia}
        deleteAction={deleteMedia}
      />
    </div>
  );
}
