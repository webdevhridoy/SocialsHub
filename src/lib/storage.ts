import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  isBlobStorageConfigured as blobConfigured,
  isSupabaseStorageConfigured as supabaseConfigured,
  parseBlobUploadResponse,
  selectStorageBackend,
  storageBackendForUrl,
  type StorageBackend,
} from "./deploy";

/**
 * Media storage (M3, Vercel Blob added for the Neon+Vercel deployment).
 *
 * Production backends, in priority order (see deploy.ts):
 * 1. Vercel Blob via REST (BLOB_READ_WRITE_TOKEN, server only) — the
 *    Neon+Vercel path; local disk does not persist on Vercel.
 * 2. Supabase Storage via REST (service-role key, server only).
 * Dev fallback: writes to public/uploads/<workspaceId>/ and serves from
 * /uploads/... — clearly dev-only; files there are not backed up and are
 * lost on redeploy. The Media page shows a warning when the fallback is on.
 *
 * Note: uploads pass through a server action, so on Vercel they are
 * subject to the platform request-body limit (~4.5 MB) even though the
 * app-level limits below are higher. Direct client uploads are a
 * future improvement.
 */

export const IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

export const VIDEO_MIME_TYPES = [
  "video/mp4",
  "video/quicktime", // .mov
  "video/webm",
] as const;

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB

export type MediaKind = "image" | "video";

export function mediaKindForMime(mimeType: string): MediaKind | null {
  if ((IMAGE_MIME_TYPES as readonly string[]).includes(mimeType)) return "image";
  if ((VIDEO_MIME_TYPES as readonly string[]).includes(mimeType)) return "video";
  return null;
}

export function isSupabaseStorageConfigured(): boolean {
  return supabaseConfigured();
}

export function isBlobStorageConfigured(): boolean {
  return blobConfigured();
}

/** Backend new uploads will use right now. */
export function getStorageBackend(): StorageBackend {
  return selectStorageBackend();
}

function bucket(): string {
  return process.env.SUPABASE_STORAGE_BUCKET || "media";
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

export interface StoredFile {
  url: string;
  storageKey: string;
  checksum: string;
  sizeBytes: number;
  backend: StorageBackend;
}

/**
 * Validate + store an uploaded file for a workspace/client.
 * Throws with a user-facing message on validation or storage failure.
 */
export async function storeUpload(params: {
  workspaceId: string;
  clientId: string;
  file: File;
}): Promise<StoredFile> {
  const { workspaceId, clientId, file } = params;

  const kind = mediaKindForMime(file.type);
  if (!kind) {
    throw new Error(
      "Unsupported file type. Images: JPEG, PNG, WebP, GIF. Videos: MP4, MOV, WebM.",
    );
  }
  const maxBytes = kind === "image" ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
  if (file.size === 0) throw new Error("The selected file is empty.");
  if (file.size > maxBytes) {
    throw new Error(
      `File is too large. ${kind === "image" ? "Images" : "Videos"} can be at most ${
        maxBytes / (1024 * 1024)
      } MB.`,
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const checksum = createHash("sha256").update(buffer).digest("hex");
  const ext = EXTENSIONS[file.type] ?? "bin";
  const objectName = `${randomUUID()}.${ext}`;
  const storageKey = `${workspaceId}/${clientId}/${objectName}`;

  if (getStorageBackend() === "vercel-blob") {
    // Vercel Blob REST upload (no SDK dependency). The pathname is
    // already unique (UUID), so no random suffix is added and the
    // stored storageKey stays the blob pathname.
    const res = await fetch(
      `https://blob.vercel-storage.com/${storageKey}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}`,
          "x-api-version": "7",
          "Content-Type": file.type,
          "x-content-type": file.type,
          "x-add-random-suffix": "0",
        },
        body: buffer,
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Vercel Blob upload failed (${res.status}). ${detail.slice(0, 200)}`,
      );
    }
    const { url } = parseBlobUploadResponse(
      await res.json().catch(() => null),
    );
    return {
      url,
      storageKey,
      checksum,
      sizeBytes: buffer.byteLength,
      backend: "vercel-blob",
    };
  }

  if (isSupabaseStorageConfigured()) {
    const base = process.env.SUPABASE_URL!.replace(/\/+$/, "");
    const res = await fetch(
      `${base}/storage/v1/object/${bucket()}/${storageKey}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
          "Content-Type": file.type,
          "x-upsert": "false",
        },
        body: buffer,
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Supabase Storage upload failed (${res.status}). ${detail.slice(0, 200)}`,
      );
    }
    return {
      url: `${base}/storage/v1/object/public/${bucket()}/${storageKey}`,
      storageKey,
      checksum,
      sizeBytes: buffer.byteLength,
      backend: "supabase",
    };
  }

  // Dev-only local fallback.
  console.warn(
    "[storage] No BLOB_READ_WRITE_TOKEN or Supabase Storage configured — " +
      "writing upload to public/uploads (dev only, not for production).",
  );
  const dir = path.join(process.cwd(), "public", "uploads", workspaceId, clientId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, objectName), buffer);
  return {
    url: `/uploads/${workspaceId}/${clientId}/${objectName}`,
    storageKey,
    checksum,
    sizeBytes: buffer.byteLength,
    backend: "local-dev",
  };
}

/**
 * Best-effort delete; never throws (row deletion proceeds regardless).
 * `url` (when known) decides the backend, so media uploaded before a
 * backend switch still deletes from the right place. Blob deletes
 * need the public URL — the pathname alone does not identify the
 * store host.
 */
export async function deleteStoredFile(
  storageKey: string,
  url?: string | null,
): Promise<void> {
  try {
    const backend = storageBackendForUrl(url);
    if (backend === "vercel-blob") {
      if (!url || !isBlobStorageConfigured()) return;
      await fetch("https://blob.vercel-storage.com/delete", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}`,
          "x-api-version": "7",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ urls: [url] }),
      });
      return;
    }
    if (backend === "supabase") {
      if (!isSupabaseStorageConfigured()) return;
      const base = process.env.SUPABASE_URL!.replace(/\/+$/, "");
      await fetch(`${base}/storage/v1/object/${bucket()}/${storageKey}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        },
      });
      return;
    }
    // Local dev fallback: storageKey is workspaceId/clientId/file under public/uploads.
    const filePath = path.join(process.cwd(), "public", "uploads", storageKey);
    // Guard against path traversal from a tampered key.
    const uploadsRoot = path.join(process.cwd(), "public", "uploads");
    if (!filePath.startsWith(uploadsRoot + path.sep)) return;
    await unlink(filePath);
  } catch {
    // Best effort only.
  }
}
