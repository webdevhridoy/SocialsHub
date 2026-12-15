import type {
  PostDestinationStatus,
  PostStatus,
  Prisma,
  SocialPlatform,
} from "@prisma/client";
import { prisma } from "./db";
import { MAX_PUBLISH_ATTEMPTS } from "./queue";
import {
  PublishError,
  type PublishMedia,
  type PublishProvider,
  type PublishResult,
} from "./providers/types";

/**
 * Publishing core (M4) — exactly-once per destination.
 *
 * The DB is the source of truth, not the queue:
 * - A destination is claimed with a conditional update
 *   (scheduled/pending + post scheduled/publishing -> publishing,
 *   attempts+1). Only the claim winner calls the provider, so
 *   duplicate jobs, sweep re-enqueues and worker restarts can never
 *   double-post. Already-published is a no-op success.
 * - Retryable provider errors: destination returns to `scheduled`
 *   with the error recorded, and the error is rethrown so BullMQ
 *   retries with exponential backoff. On the final attempt (or a
 *   non-retryable error) it is marked `failed` and the job completes.
 * - Post status rollup: all published -> published; some published
 *   and the rest failed/cancelled -> published (partial success,
 *   noted in JobLog); all failed -> failed; any publishing ->
 *   publishing; otherwise scheduled.
 * - Every attempt/outcome writes a JobLog row. Tokens are decrypted
 *   here and never logged.
 *
 * Provider and repository are injectable so scripts/test-publishing.ts
 * can prove the semantics without DB/Redis/Meta.
 */

export interface DestinationRecord {
  id: string;
  postId: string;
  caption: string;
  status: PostDestinationStatus;
  attempts: number;
  externalPostId: string | null;
  externalUrl: string | null;
  postStatus: PostStatus;
  scheduledAt: Date | null;
  postTitle: string;
  clientName: string;
  firstComment: string | null;
  firstCommentStatus: string | null;
  account: {
    platform: SocialPlatform;
    externalId: string;
    status: string;
    accessTokenEncrypted: string | null;
  };
  media: PublishMedia[];
}

export interface JobLogEntry {
  type: string;
  refId: string;
  status: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface PublishingRepo {
  getDestination(id: string): Promise<DestinationRecord | null>;
  /**
   * Atomically claim for publishing: only from scheduled/pending while
   * the post is scheduled/publishing. Increments attempts and stamps
   * lastAttemptAt. Returns false if someone else claimed it or it is
   * no longer publishable.
   */
  claimDestination(id: string): Promise<boolean>;
  markPublished(id: string, result: PublishResult): Promise<void>;
  markAttemptFailed(
    id: string,
    error: string,
    final: boolean,
  ): Promise<void>;
  /** Claim first-comment posting (null/failed -> posting). */
  claimFirstComment(id: string): Promise<boolean>;
  markFirstComment(
    id: string,
    status: "posted" | "failed",
    commentId: string | null,
    error: string | null,
  ): Promise<void>;
  listDestinationStatuses(
    postId: string,
  ): Promise<PostDestinationStatus[]>;
  updatePostStatus(postId: string, status: PostStatus): Promise<void>;
  log(entry: JobLogEntry): Promise<void>;
}

export type PublishOutcome =
  | { outcome: "published"; result: PublishResult }
  | { outcome: "already_published" }
  | { outcome: "skipped"; reason: string }
  | { outcome: "failed"; error: string };

export interface PublishOptions {
  provider?: PublishProvider;
  repo?: PublishingRepo;
  decrypt?: (encrypted: string) => string;
  maxAttempts?: number;
  now?: () => Date;
  /** Injectable for tests; default posts via Meta Graph. */
  postFirstComment?: (
    destination: DestinationRecord,
    accessToken: string,
    externalPostId: string,
    text: string,
  ) => Promise<{ ok: boolean; providerReplyId?: string; error?: string }>;
  /** Injectable for tests; default sends Telegram alert if configured. */
  notify?: (text: string) => Promise<unknown>;
}

async function notifyBestEffort(
  options: PublishOptions,
  destination: DestinationRecord,
  ok: boolean,
  externalUrl: string | null,
  error?: string,
): Promise<void> {
  try {
    const { formatPublishAlert, sendTelegramAlert } = await import("./telegram");
    const text = formatPublishAlert({
      ok,
      clientName: destination.clientName,
      platform: destination.account.platform,
      title: destination.postTitle,
      externalUrl,
      error,
    });
    await (options.notify ? options.notify(text) : sendTelegramAlert(text));
  } catch {
    // Alerts must never affect publishing.
  }
}

async function rollupPostStatus(
  repo: PublishingRepo,
  postId: string,
): Promise<void> {
  const statuses = await repo.listDestinationStatuses(postId);
  if (statuses.length === 0) return;
  const published = statuses.filter((s) => s === "published").length;
  const failed = statuses.filter((s) => s === "failed").length;
  const cancelled = statuses.filter((s) => s === "cancelled").length;
  const active = statuses.length - published - failed - cancelled;

  let next: PostStatus;
  if (active > 0) {
    next = statuses.includes("publishing") ? "publishing" : "scheduled";
  } else if (published === statuses.length) {
    next = "published";
  } else if (published > 0) {
    // Partial success: post counts as published; failures stay visible
    // per-destination and in JobLog.
    next = "published";
  } else if (failed > 0) {
    next = "failed";
  } else {
    next = "cancelled";
  }
  await repo.updatePostStatus(postId, next);
  if (active === 0 && published > 0 && failed > 0) {
    await repo.log({
      type: "publish",
      refId: postId,
      status: "partial",
      message: `Post partially published: ${published} published, ${failed} failed.`,
      metadata: { postId, published, failed },
    });
  }
}

export async function publishDestination(
  destinationId: string,
  options: PublishOptions = {},
): Promise<PublishOutcome> {
  const repo = options.repo ?? prismaPublishingRepo;
  const maxAttempts = options.maxAttempts ?? MAX_PUBLISH_ATTEMPTS;
  const now = options.now ?? (() => new Date());

  const destination = await repo.getDestination(destinationId);
  if (!destination) return { outcome: "skipped", reason: "not_found" };
  if (destination.status === "published") {
    return { outcome: "already_published" };
  }
  if (destination.status === "cancelled") {
    return { outcome: "skipped", reason: "cancelled" };
  }
  if (destination.status === "failed") {
    return { outcome: "skipped", reason: "failed" };
  }
  // A stale job must never publish a draft/unscheduled post, and a job
  // that fires early leaves the destination scheduled for the sweep.
  if (
    destination.postStatus !== "scheduled" &&
    destination.postStatus !== "publishing"
  ) {
    return { outcome: "skipped", reason: `post_${destination.postStatus}` };
  }
  if (
    destination.scheduledAt &&
    destination.scheduledAt.getTime() > now().getTime() + 5_000
  ) {
    return { outcome: "skipped", reason: "not_due" };
  }

  const claimed = await repo.claimDestination(destinationId);
  if (!claimed) {
    const fresh = await repo.getDestination(destinationId);
    if (fresh?.status === "published") {
      return { outcome: "already_published" };
    }
    return { outcome: "skipped", reason: "in_progress" };
  }
  const attempt = destination.attempts + 1;

  const failFinal = async (error: string): Promise<PublishOutcome> => {
    await repo.markAttemptFailed(destinationId, error, true);
    await repo.log({
      type: "publish",
      refId: destinationId,
      status: "failed",
      message: error,
      metadata: { postId: destination.postId, attempt },
    });
    await rollupPostStatus(repo, destination.postId);
    await notifyBestEffort(options, destination, false, null, error);
    return { outcome: "failed", error };
  };

  if (destination.account.status !== "connected") {
    return failFinal(
      `Account is ${destination.account.status}; reconnect it before publishing.`,
    );
  }
  if (!destination.account.accessTokenEncrypted) {
    return failFinal("Account has no stored access token; reconnect it.");
  }

  let accessToken: string;
  try {
    const decrypt =
      options.decrypt ??
      (await import("./crypto")).decryptToken;
    accessToken = decrypt(destination.account.accessTokenEncrypted);
  } catch {
    return failFinal(
      "Stored access token could not be decrypted; reconnect the account.",
    );
  }

  const provider =
    options.provider ?? (await import("./providers/meta")).metaProvider;

  try {
    const result = await provider.publish({
      platform: destination.account.platform,
      externalId: destination.account.externalId,
      accessToken,
      caption: destination.caption,
      media: destination.media,
    });
    await repo.markPublished(destinationId, result);
    await repo.log({
      type: "publish",
      refId: destinationId,
      status: "published",
      message: result.note ?? `Published as ${result.externalPostId}.`,
      metadata: {
        postId: destination.postId,
        attempt,
        externalPostId: result.externalPostId,
        externalUrl: result.externalUrl,
        platform: destination.account.platform,
      },
    });
    await rollupPostStatus(repo, destination.postId);
    // Auto first comment (Phase 1): user-written text only,
    // best-effort, claimed so retries never double-comment, and a
    // failure here never fails the publish.
    const firstComment = destination.firstComment?.trim();
    if (firstComment && destination.firstCommentStatus !== "posted") {
      try {
        if (await repo.claimFirstComment(destinationId)) {
          const postFirst =
            options.postFirstComment ??
            (async (dest, _token, externalPostId, text) => {
              const { postFirstComment } = await import("./meta-comments");
              const row = await prisma.socialAccount.findFirst({
                where: { destinations: { some: { id: dest.id } } },
                select: { name: true, accessTokenEncrypted: true },
              });
              if (!row) return { ok: false, error: "Account not found." };
              return postFirstComment(row, externalPostId, text);
            });
          const fc = await postFirst(
            destination,
            accessToken,
            result.externalPostId,
            firstComment,
          );
          await repo.markFirstComment(
            destinationId,
            fc.ok ? "posted" : "failed",
            (fc.ok ? fc.providerReplyId : undefined) ?? null,
            fc.ok ? null : (fc.error ?? "First comment failed."),
          );
          await repo.log({
            type: "first_comment",
            refId: destinationId,
            status: fc.ok ? "posted" : "failed",
            message: fc.ok
              ? "First comment posted."
              : `First comment failed: ${fc.error ?? "unknown"}`,
            metadata: { postId: destination.postId },
          });
        }
      } catch (fcError) {
        await repo
          .markFirstComment(
            destinationId,
            "failed",
            null,
            fcError instanceof Error ? fcError.message : "First comment failed.",
          )
          .catch(() => undefined);
      }
    }
    await notifyBestEffort(options, destination, true, result.externalUrl);
    return { outcome: "published", result };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Publishing failed.";
    const retryable =
      error instanceof PublishError ? error.retryable : true;
    if (!retryable || attempt >= maxAttempts) {
      return failFinal(message);
    }
    await repo.markAttemptFailed(destinationId, message, false);
    await repo.log({
      type: "publish",
      refId: destinationId,
      status: "retrying",
      message,
      metadata: { postId: destination.postId, attempt, maxAttempts },
    });
    await rollupPostStatus(repo, destination.postId);
    // Rethrow so BullMQ schedules the retry with backoff.
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Prisma-backed repository                                            */
/* ------------------------------------------------------------------ */

export const prismaPublishingRepo: PublishingRepo = {
  async getDestination(id) {
    const row = await prisma.postDestination.findUnique({
      where: { id },
      include: {
        socialAccount: true,
        post: {
          select: {
            status: true,
            scheduledAt: true,
            title: true,
            firstComment: true,
            client: { select: { name: true } },
            postMedia: {
              orderBy: { sortOrder: "asc" },
              include: { media: { select: { url: true, type: true } } },
            },
          },
        },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      postId: row.postId,
      caption: row.caption,
      status: row.status,
      attempts: row.attempts,
      externalPostId: row.externalPostId,
      externalUrl: row.externalUrl,
      postStatus: row.post.status,
      scheduledAt: row.post.scheduledAt,
      postTitle: row.post.title,
      clientName: row.post.client.name,
      firstComment: row.post.firstComment,
      firstCommentStatus: row.firstCommentStatus,
      account: {
        platform: row.socialAccount.platform,
        externalId: row.socialAccount.externalId,
        status: row.socialAccount.status,
        accessTokenEncrypted: row.socialAccount.accessTokenEncrypted,
      },
      media: row.post.postMedia.map((pm) => ({
        url: pm.media.url,
        type: pm.media.type,
      })),
    };
  },

  async claimDestination(id) {
    const claimed = await prisma.postDestination.updateMany({
      where: {
        id,
        status: { in: ["scheduled", "pending"] },
        post: { status: { in: ["scheduled", "publishing"] } },
      },
      data: {
        status: "publishing",
        attempts: { increment: 1 },
        lastAttemptAt: new Date(),
        error: null,
      },
    });
    if (claimed.count === 1) {
      // Reflect in-progress on the post (best-effort).
      const dest = await prisma.postDestination.findUnique({
        where: { id },
        select: { postId: true },
      });
      if (dest) {
        await prisma.post.updateMany({
          where: { id: dest.postId, status: "scheduled" },
          data: { status: "publishing" },
        });
      }
    }
    return claimed.count === 1;
  },

  async markPublished(id, result) {
    await prisma.postDestination.update({
      where: { id },
      data: {
        status: "published",
        externalPostId: result.externalPostId,
        externalUrl: result.externalUrl,
        publishedAt: new Date(),
        error: null,
      },
    });
  },

  async markAttemptFailed(id, error, final) {
    await prisma.postDestination.update({
      where: { id },
      data: {
        // Non-final failures go back to scheduled so the BullMQ retry
        // (or the sweep) can claim the destination again.
        status: final ? "failed" : "scheduled",
        error,
        lastAttemptAt: new Date(),
      },
    });
  },

  async claimFirstComment(id) {
    const claimed = await prisma.postDestination.updateMany({
      where: {
        id,
        OR: [{ firstCommentStatus: null }, { firstCommentStatus: "failed" }],
      },
      data: { firstCommentStatus: "posting", firstCommentError: null },
    });
    return claimed.count === 1;
  },

  async markFirstComment(id, status, commentId, error) {
    await prisma.postDestination.update({
      where: { id },
      data: {
        firstCommentStatus: status,
        firstCommentId: commentId,
        firstCommentError: error,
      },
    });
  },

  async listDestinationStatuses(postId) {
    const rows = await prisma.postDestination.findMany({
      where: { postId },
      select: { status: true },
    });
    return rows.map((r) => r.status);
  },

  async updatePostStatus(postId, status) {
    await prisma.post.update({ where: { id: postId }, data: { status } });
  },

  async log(entry) {
    await prisma.jobLog.create({
      data: {
        type: entry.type,
        refId: entry.refId,
        status: entry.status,
        message: entry.message,
        metadata: (entry.metadata ?? undefined) as
          | Prisma.InputJsonValue
          | undefined,
      },
    });
  },
};
