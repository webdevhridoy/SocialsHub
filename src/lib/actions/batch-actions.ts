"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PostStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { enqueuePublish } from "@/lib/queue";
import { assignQueueSlots } from "@/lib/time";
import {
  EDITOR_ROLES,
  MANAGER_ROLES,
  getClientForUser,
  requireUser,
  requireWorkspaceMember,
} from "@/lib/tenant";

/**
 * Weekly batch approval (M5), from the calendar page side panel.
 *
 * Intents:
 * - approve: manager+; each selected draft/in_review/approved post keeps
 *   its future scheduledAt or is assigned the next queue slot (client
 *   queueTimes, selection order, skipping occupied slots); post +
 *   destinations become `scheduled` and publish jobs are enqueued.
 * - reject: manager+; posts become `rejected`, destinations `cancelled`.
 * - fill: editor+; posts without a future scheduledAt get the next queue
 *   slots assigned; status is unchanged.
 *
 * Every action is tenant-checked (posts must belong to the client in a
 * workspace the user is a member of) and writes JobLog audit entries.
 */

const BATCHABLE_STATUSES: PostStatus[] = ["draft", "in_review", "approved"];

function backToCalendar(formData: FormData, params: Record<string, string>): never {
  const search = new URLSearchParams();
  for (const key of ["view", "date", "status"]) {
    const value = String(formData.get(key) ?? "");
    if (value) search.set(key, value);
  }
  for (const [key, value] of Object.entries(params)) search.set(key, value);
  redirect(`/dashboard/calendar?${search.toString()}`);
}

export async function batchPostAction(formData: FormData) {
  const user = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  const intent = String(formData.get("intent") ?? "");
  const postIds = formData.getAll("postIds").map(String).filter(Boolean);

  if (!["approve", "reject", "fill"].includes(intent)) {
    backToCalendar(formData, { error: "Unknown batch action." });
  }
  if (postIds.length === 0) {
    backToCalendar(formData, { error: "Select at least one post first." });
  }

  const client = await getClientForUser(user.id, clientId);
  if (!client) throw new Error("Client not found in your workspaces.");

  // Role gates: approve/reject are manager+; filling queue slots editor+.
  await requireWorkspaceMember(
    user.id,
    client.workspaceId,
    intent === "fill" ? EDITOR_ROLES : MANAGER_ROLES,
  );

  // Tenant isolation: only this client's batchable posts, in selection order.
  const found = await prisma.post.findMany({
    where: {
      id: { in: postIds },
      workspaceId: client.workspaceId,
      clientId: client.id,
      status: { in: BATCHABLE_STATUSES },
    },
    include: { destinations: { select: { id: true, idempotencyKey: true } } },
  });
  const byId = new Map(found.map((p) => [p.id, p]));
  const posts = postIds
    .map((id) => byId.get(id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  if (posts.length === 0) {
    backToCalendar(formData, {
      error: "None of the selected posts can be batch-processed (draft / in review only).",
    });
  }

  const now = new Date();

  if (intent === "reject") {
    await prisma.$transaction(async (tx) => {
      for (const post of posts) {
        await tx.post.update({
          where: { id: post.id },
          data: { status: "rejected" },
        });
        await tx.postDestination.updateMany({
          where: { postId: post.id, status: { in: ["pending", "scheduled"] } },
          data: { status: "cancelled" },
        });
        await tx.jobLog.create({
          data: {
            type: "batch_reject",
            refId: post.id,
            status: "rejected",
            message: `Post "${post.title}" rejected in batch review by ${user.email ?? user.id}.`,
            metadata: { clientId: client.id, workspaceId: client.workspaceId },
          },
        });
      }
    });
    revalidatePath("/dashboard/calendar");
    revalidatePath("/dashboard/composer");
    backToCalendar(formData, { batch: `Rejected ${posts.length} post(s).` });
  }

  // approve / fill both need queue slots for posts without a future time.
  const needsSlot = posts.filter(
    (p) => !p.scheduledAt || p.scheduledAt.getTime() <= now.getTime(),
  );

  let assigned = new Map<string, Date>();
  if (needsSlot.length > 0) {
    // Occupied = this client's already-scheduled future posts (excluding
    // the selected ones keeping their times) so slots never double-book.
    const occupiedPosts = await prisma.post.findMany({
      where: {
        workspaceId: client.workspaceId,
        clientId: client.id,
        status: { in: ["scheduled", "publishing"] },
        scheduledAt: { gt: now },
      },
      select: { scheduledAt: true },
    });
    const occupied = [
      ...occupiedPosts
        .map((p) => p.scheduledAt)
        .filter((d): d is Date => Boolean(d)),
      ...posts
        .filter((p) => p.scheduledAt && p.scheduledAt.getTime() > now.getTime())
        .map((p) => p.scheduledAt as Date),
    ];
    const slots = assignQueueSlots({
      count: needsSlot.length,
      queueTimes: client.queueTimes,
      timeZone: client.timezone,
      from: now,
      occupied,
    });
    assigned = new Map(needsSlot.map((post, i) => [post.id, slots[i]]));
  }

  if (intent === "fill") {
    if (needsSlot.length === 0) {
      backToCalendar(formData, {
        batch: "All selected posts already have a future time — nothing to fill.",
      });
    }
    await prisma.$transaction(async (tx) => {
      for (const post of needsSlot) {
        const scheduledAt = assigned.get(post.id)!;
        await tx.post.update({ where: { id: post.id }, data: { scheduledAt } });
        await tx.jobLog.create({
          data: {
            type: "batch_fill_queue",
            refId: post.id,
            status: post.status,
            message: `Queue slot ${scheduledAt.toISOString()} assigned to "${post.title}" (status unchanged).`,
            metadata: { clientId: client.id, workspaceId: client.workspaceId },
          },
        });
      }
    });
    revalidatePath("/dashboard/calendar");
    revalidatePath("/dashboard/composer");
    backToCalendar(formData, {
      batch: `Assigned queue slots to ${needsSlot.length} post(s) at ${client.queueTimes.join(", ")} (${client.timezone}).`,
    });
  }

  // intent === "approve"
  const approvable = posts.filter((p) => p.destinations.length > 0);
  const skipped = posts.length - approvable.length;
  if (approvable.length === 0) {
    backToCalendar(formData, {
      error:
        "Selected posts have no destination accounts. Open them in the composer and select accounts first.",
    });
  }

  const scheduledDestinations: { id: string; idempotencyKey: string; at: Date }[] = [];

  await prisma.$transaction(async (tx) => {
    for (const post of approvable) {
      const scheduledAt =
        assigned.get(post.id) ?? (post.scheduledAt as Date);
      await tx.post.update({
        where: { id: post.id },
        data: { status: "scheduled", scheduledAt },
      });
      await tx.postDestination.updateMany({
        where: { postId: post.id, status: { in: ["pending", "scheduled", "cancelled"] } },
        data: { status: "scheduled", error: null },
      });
      for (const destination of post.destinations) {
        scheduledDestinations.push({
          id: destination.id,
          idempotencyKey: destination.idempotencyKey,
          at: scheduledAt,
        });
      }
      await tx.jobLog.create({
        data: {
          type: "batch_approve",
          refId: post.id,
          status: "scheduled",
          message: `Post "${post.title}" approved in batch review, scheduled for ${scheduledAt.toISOString()}.`,
          metadata: {
            clientId: client.id,
            workspaceId: client.workspaceId,
            destinations: post.destinations.length,
          },
        },
      });
    }
  });

  // Enqueue publish jobs; failures never fail approval — worker sweep recovers.
  const results = await Promise.allSettled(
    scheduledDestinations.map((d) => enqueuePublish(d.id, d.at, d.idempotencyKey)),
  );
  for (const result of results) {
    if (result.status === "rejected") {
      console.warn(
        "[batch] Failed to enqueue publish job; worker sweep will recover:",
        result.reason instanceof Error ? result.reason.message : result.reason,
      );
    }
  }

  revalidatePath("/dashboard/calendar");
  revalidatePath("/dashboard/composer");
  backToCalendar(formData, {
    batch:
      `Approved + scheduled ${approvable.length} post(s).` +
      (skipped > 0 ? ` Skipped ${skipped} without destinations.` : ""),
  });
}
