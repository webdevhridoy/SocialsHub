"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { PostStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { enqueuePublish } from "@/lib/queue";
import {
  EDITOR_ROLES,
  MANAGER_ROLES,
  getClientForUser,
  requireUser,
  requireWorkspaceMember,
} from "@/lib/tenant";

/**
 * Composer actions (M3). Publishing is M4 — nothing here calls Meta APIs.
 *
 * Status flow enforced server-side:
 *   draft -> in_review -> approved -> scheduled
 * The "approve + schedule" action combines the last two steps (manager+,
 * requires a future scheduledAt and at least one destination) and marks
 * every destination `scheduled` for the M4 worker.
 */

const EDITABLE_STATUSES: PostStatus[] = [
  "draft",
  "in_review",
  "approved",
  "scheduled",
  "rejected",
  "failed",
  "cancelled",
];

const postSchema = z.object({
  postId: z.string().optional(),
  clientId: z.string().min(1),
  title: z.string().trim().min(1, "Title is required.").max(200),
  baseCaption: z.string().trim().min(1, "Caption is required.").max(10000),
  hashtags: z.string().trim().max(1000).optional(),
  firstComment: z.string().trim().max(2000).optional(),
  scheduledAt: z.string().trim().optional(),
  intent: z.enum(["draft", "review", "schedule"]),
  scheduleMode: z.enum(["publish", "later", "draft"]).optional(),
});

/** Convert a datetime-local wall time in `timeZone` to a UTC Date. */
function zonedWallTimeToUtc(value: string, timeZone: string): Date | null {
  // value: "2026-12-14T11:00" (optionally with seconds)
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const asUtc = Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0));

  // Offset of timeZone at that instant, via Intl parts.
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(asUtc));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const zonedAsUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour") % 24,
    get("minute"),
    get("second"),
  );
  return new Date(asUtc - (zonedAsUtc - asUtc));
}

function fail(postId: string | undefined, message: string): never {
  const edit = postId ? `&postId=${encodeURIComponent(postId)}` : "";
  redirect(`/dashboard/composer?error=${encodeURIComponent(message)}${edit}`);
}

export async function savePost(formData: FormData) {
  const user = await requireUser();

  const parsed = postSchema.safeParse({
    postId: String(formData.get("postId") ?? "") || undefined,
    clientId: String(formData.get("clientId") ?? ""),
    title: String(formData.get("title") ?? ""),
    baseCaption: String(formData.get("baseCaption") ?? ""),
    hashtags: String(formData.get("hashtags") ?? "") || undefined,
    firstComment: String(formData.get("firstComment") ?? "") || undefined,
    scheduledAt: String(formData.get("scheduledAt") ?? "") || undefined,
    intent: String(formData.get("intent") ?? "draft"),
    scheduleMode: String(formData.get("scheduleMode") ?? "") || undefined,
  });
  if (!parsed.success) {
    fail(
      String(formData.get("postId") ?? "") || undefined,
      parsed.error.issues[0]?.message ?? "Invalid input.",
    );
  }
  const data = parsed.data;

  const client = await getClientForUser(user.id, data.clientId);
  if (!client) throw new Error("Client not found in your workspaces.");

  // Role gates: editor+ to create/edit/submit; manager+ to approve+schedule.
  await requireWorkspaceMember(
    user.id,
    client.workspaceId,
    data.intent === "schedule" ? MANAGER_ROLES : EDITOR_ROLES,
  );

  // Existing post (edit): must belong to this client/workspace.
  let existing = null;
  if (data.postId) {
    existing = await prisma.post.findFirst({
      where: { id: data.postId, workspaceId: client.workspaceId, clientId: client.id },
      select: { id: true, status: true },
    });
    if (!existing) fail(data.postId, "Post not found for this client.");
    if (!EDITABLE_STATUSES.includes(existing.status)) {
      fail(data.postId, `A ${existing.status} post can no longer be edited.`);
    }
  }

  // Destinations: only connected accounts of this client.
  const destinationIds = formData
    .getAll("destinationIds")
    .map(String)
    .filter(Boolean);
  const accounts = destinationIds.length
    ? await prisma.socialAccount.findMany({
        where: {
          id: { in: destinationIds },
          workspaceId: client.workspaceId,
          clientId: client.id,
          status: "connected",
        },
        select: { id: true },
      })
    : [];
  if (accounts.length !== destinationIds.length) {
    fail(data.postId, "One of the selected destinations is not a connected account of this client.");
  }

  // Media: only this client's library items.
  const mediaIds = formData.getAll("mediaIds").map(String).filter(Boolean);
  const media = mediaIds.length
    ? await prisma.media.findMany({
        where: { id: { in: mediaIds }, workspaceId: client.workspaceId, clientId: client.id },
        select: { id: true },
      })
    : [];
  if (media.length !== mediaIds.length) {
    fail(data.postId, "One of the selected media items does not belong to this client.");
  }

  // Schedule validation.
  let scheduledAt: Date | null = null;
  if (data.scheduledAt) {
    scheduledAt = zonedWallTimeToUtc(data.scheduledAt, client.timezone);
    if (!scheduledAt) fail(data.postId, "Invalid scheduled date/time.");
  }
  if (data.intent === "schedule" && data.scheduleMode === "publish") {
    // Publish now: due immediately; the publish sweep/cron picks it up.
    scheduledAt = new Date();
  }
  if (data.intent === "schedule") {
    if (!scheduledAt) fail(data.postId, "Pick a date and time to schedule this post.");
    if (data.scheduleMode !== "publish" && scheduledAt.getTime() <= Date.now()) {
      fail(data.postId, "Scheduled time must be in the future.");
    }
    if (accounts.length === 0) {
      fail(data.postId, "Select at least one destination account to schedule.");
    }
  }
  if (data.intent === "review") {
    const from = existing?.status ?? "draft";
    if (!["draft", "in_review", "rejected"].includes(from)) {
      fail(data.postId, `A ${from} post cannot be submitted for review.`);
    }
    if (accounts.length === 0) {
      fail(data.postId, "Select at least one destination before submitting for review.");
    }
  }

  const nextStatus: PostStatus =
    data.intent === "schedule"
      ? "scheduled"
      : data.intent === "review"
        ? "in_review"
        : "draft";
  const destinationStatus = data.intent === "schedule" ? "scheduled" : "pending";

  const postId = existing?.id ?? randomUUID();

  await prisma.$transaction(async (tx) => {
    if (existing) {
      await tx.post.update({
        where: { id: postId },
        data: {
          title: data.title,
          baseCaption: data.baseCaption,
          firstComment: data.firstComment ?? null,
          status: nextStatus,
          scheduledAt,
        },
      });
    } else {
      await tx.post.create({
        data: {
          id: postId,
          workspaceId: client.workspaceId,
          clientId: client.id,
          createdById: user.id,
          title: data.title,
          baseCaption: data.baseCaption,
          firstComment: data.firstComment ?? null,
          status: nextStatus,
          scheduledAt,
        },
      });
    }

    // Sync destinations: remove unselected, upsert selected with captions.
    await tx.postDestination.deleteMany({
      where: { postId, socialAccountId: { notIn: accounts.map((a) => a.id) } },
    });
    for (const account of accounts) {
      const caption =
        String(formData.get(`caption_${account.id}`) ?? "").trim() ||
        data.baseCaption;
      await tx.postDestination.upsert({
        where: {
          postId_socialAccountId: { postId, socialAccountId: account.id },
        },
        create: {
          postId,
          socialAccountId: account.id,
          caption,
          status: destinationStatus,
          idempotencyKey: `${postId}:${account.id}`,
        },
        update: { caption, status: destinationStatus, error: null },
      });
    }

    // Sync media selection (order = form order).
    await tx.postMedia.deleteMany({ where: { postId } });
    if (mediaIds.length) {
      await tx.postMedia.createMany({
        data: mediaIds.map((mediaId, i) => ({ postId, mediaId, sortOrder: i })),
      });
    }
  });

  // M4: enqueue one publish job per destination. Enqueue failures must
  // not fail scheduling — the worker sweep re-enqueues due destinations
  // from the DB, so the scheduled rows above are the source of truth.
  if (data.intent === "schedule" && scheduledAt) {
    const destinations = await prisma.postDestination.findMany({
      where: { postId, status: "scheduled" },
      select: { id: true, idempotencyKey: true },
    });
    const results = await Promise.allSettled(
      destinations.map((d) =>
        enqueuePublish(d.id, scheduledAt, d.idempotencyKey),
      ),
    );
    for (const result of results) {
      if (result.status === "rejected") {
        console.warn(
          "[composer] Failed to enqueue publish job; worker sweep will recover:",
          result.reason instanceof Error ? result.reason.message : result.reason,
        );
      }
    }
  }

  revalidatePath("/dashboard/composer");
  redirect(
    `/dashboard/composer?saved=${nextStatus}&postId=${encodeURIComponent(postId)}`,
  );
}

export async function deletePost(formData: FormData) {
  const user = await requireUser();
  const postId = String(formData.get("postId") ?? "");

  const post = await prisma.post.findFirst({
    where: {
      id: postId,
      workspace: { members: { some: { userId: user.id } } },
    },
    select: { id: true, workspaceId: true, status: true },
  });
  if (!post) throw new Error("Post not found in your workspaces.");
  await requireWorkspaceMember(user.id, post.workspaceId, EDITOR_ROLES);
  if (post.status === "publishing" || post.status === "published") {
    redirect(
      `/dashboard/composer?error=${encodeURIComponent(`A ${post.status} post cannot be deleted.`)}`,
    );
  }

  await prisma.post.delete({ where: { id: post.id } });
  revalidatePath("/dashboard/composer");
  redirect("/dashboard/composer?deleted=1");
}
