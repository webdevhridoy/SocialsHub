import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Pure deployment helpers for the Neon + Vercel path.
 *
 * Kept free of `server-only`, Prisma and Next imports so
 * scripts/test-deploy-adapt.ts can exercise the selection/auth logic
 * without a database or a live Vercel project.
 *
 * - Storage backend selection: Vercel Blob (primary on Vercel, where
 *   local disk does not persist) > Supabase Storage > local dev disk.
 * - Cron auth for /api/cron/publish: shared-secret check used by both
 *   Vercel Cron (Authorization: Bearer $CRON_SECRET) and external
 *   schedulers such as cron-job.org (either header).
 */

export type StorageBackend = "vercel-blob" | "supabase" | "local-dev";

export type EnvLike = Record<string, string | undefined>;

function present(value: string | undefined): boolean {
  return Boolean(value && value.trim());
}

export function isBlobStorageConfigured(env: EnvLike = process.env): boolean {
  return present(env.BLOB_READ_WRITE_TOKEN);
}

export function isSupabaseStorageConfigured(
  env: EnvLike = process.env,
): boolean {
  return present(env.SUPABASE_URL) && present(env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * Which backend new uploads go to. Blob wins when both are configured
 * (the Neon+Vercel deployment has no Supabase project at all).
 */
export function selectStorageBackend(
  env: EnvLike = process.env,
): StorageBackend {
  if (isBlobStorageConfigured(env)) return "vercel-blob";
  if (isSupabaseStorageConfigured(env)) return "supabase";
  return "local-dev";
}

/**
 * Which backend an existing media URL belongs to, for best-effort
 * deletes. Falls back to the currently selected backend when the URL
 * shape is unrecognized (or absent).
 */
export function storageBackendForUrl(
  url: string | null | undefined,
  env: EnvLike = process.env,
): StorageBackend {
  if (url) {
    if (url.includes(".blob.vercel-storage.com/")) return "vercel-blob";
    if (url.includes("/storage/v1/object/public/")) return "supabase";
    if (url.startsWith("/uploads/")) return "local-dev";
  }
  return selectStorageBackend(env);
}

/**
 * Validate a Vercel Blob REST upload response and extract the public
 * URL. Throws with a user-facing message on a malformed response —
 * a 200 without a usable URL must never be stored as media.
 */
export function parseBlobUploadResponse(payload: unknown): {
  url: string;
  pathname: string | null;
} {
  const record =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : null;
  const url = record?.url;
  if (typeof url !== "string" || !url.startsWith("https://")) {
    throw new Error(
      "Vercel Blob upload did not return a public URL. Check the Blob store connection and try again.",
    );
  }
  const pathname = record?.pathname;
  return { url, pathname: typeof pathname === "string" ? pathname : null };
}

/* ------------------------------------------------------------------ */
/* Cron auth                                                           */
/* ------------------------------------------------------------------ */

export type CronAuthResult = "ok" | "unauthorized" | "disabled";

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/** Constant-time secret comparison (hash first: no length leak). */
export function secretsMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  return timingSafeEqual(sha256(provided), sha256(expected));
}

/**
 * Authorize a cron request.
 *
 * - `disabled` when CRON_SECRET is unset/blank: the endpoint must not
 *   run unauthenticated just because the operator forgot the secret.
 * - `ok` when either `Authorization: Bearer <secret>` (Vercel Cron
 *   sends this automatically) or `x-cron-secret: <secret>` matches.
 * - `unauthorized` otherwise.
 */
export function verifyCronAuth(params: {
  authorization?: string | null;
  cronSecretHeader?: string | null;
  secret?: string | null;
}): CronAuthResult {
  const secret = params.secret?.trim();
  if (!secret) return "disabled";

  const candidates: string[] = [];
  const authorization = params.authorization?.trim();
  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    if (match) candidates.push(match[1].trim());
  }
  const header = params.cronSecretHeader?.trim();
  if (header) candidates.push(header);

  return candidates.some((candidate) => secretsMatch(candidate, secret))
    ? "ok"
    : "unauthorized";
}
