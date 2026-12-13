"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { deleteStoredFile, mediaKindForMime, storeUpload } from "@/lib/storage";
import {
  EDITOR_ROLES,
  getClientForUser,
  requireUser,
  requireWorkspaceMember,
} from "@/lib/tenant";

/**
 * Upload a file into the active client's media library.
 * Membership + editor role re-checked server-side; the client must belong
 * to a workspace the user is a member of (tenant isolation).
 */
export async function uploadMedia(formData: FormData) {
  const user = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  const file = formData.get("file");

  const client = await getClientForUser(user.id, clientId);
  if (!client) throw new Error("Client not found in your workspaces.");
  await requireWorkspaceMember(user.id, client.workspaceId, EDITOR_ROLES);

  if (!(file instanceof File)) {
    redirect("/dashboard/media?error=Please%20choose%20a%20file%20to%20upload.");
  }

  let stored;
  try {
    stored = await storeUpload({
      workspaceId: client.workspaceId,
      clientId: client.id,
      file: file as File,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upload failed.";
    redirect(`/dashboard/media?error=${encodeURIComponent(message)}`);
  }

  const kind = mediaKindForMime((file as File).type);
  await prisma.media.create({
    data: {
      workspaceId: client.workspaceId,
      clientId: client.id,
      uploaderId: user.id,
      url: stored.url,
      storageKey: stored.storageKey,
      type: kind === "video" ? "video" : "image",
      mimeType: (file as File).type,
      sizeBytes: stored.sizeBytes,
      checksum: stored.checksum,
    },
  });

  revalidatePath("/dashboard/media");
  revalidatePath("/dashboard/composer");
  redirect("/dashboard/media?uploaded=1");
}

/** Delete a media item (row + stored file, best effort). */
export async function deleteMedia(formData: FormData) {
  const user = await requireUser();
  const mediaId = String(formData.get("mediaId") ?? "");

  const media = await prisma.media.findFirst({
    where: {
      id: mediaId,
      workspace: { members: { some: { userId: user.id } } },
    },
    select: { id: true, workspaceId: true, storageKey: true, url: true },
  });
  if (!media) throw new Error("Media not found in your workspaces.");
  await requireWorkspaceMember(user.id, media.workspaceId, EDITOR_ROLES);

  await prisma.media.delete({ where: { id: media.id } });
  await deleteStoredFile(media.storageKey, media.url);

  revalidatePath("/dashboard/media");
  revalidatePath("/dashboard/composer");
  redirect("/dashboard/media?deleted=1");
}
