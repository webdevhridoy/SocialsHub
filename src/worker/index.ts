/**
 * SocialsHub publishing worker (M4). Run with: npm run worker
 *
 * - Consumes the BullMQ "social-publishing" queue (concurrency 5) and
 *   calls publishDestination() per destination. Retryable failures are
 *   rethrown by the publishing core so BullMQ retries with backoff.
 * - A repeatable sweep job every 60s re-enqueues due scheduled
 *   destinations from the DB, recovering anything missed while Redis
 *   or the worker was down. Job ids are idempotency keys, so the
 *   sweep never creates duplicate jobs, and the DB claim in
 *   publishDestination guarantees exactly-once publishing.
 *
 * This file is never imported by the Next.js app.
 */
import { Worker, type Job } from "bullmq";
import { prisma } from "../lib/db";
import { publishDestination } from "../lib/publishing";
import {
  PUBLISH_QUEUE_NAME,
  closePublishQueue,
  createRedisConnection,
  enqueuePublish,
  getPublishQueue,
  redisUrl,
  type PublishJobData,
} from "../lib/queue";

const SWEEP_EVERY_MS = 60_000;

async function sweepDueDestinations(): Promise<number> {
  const due = await prisma.postDestination.findMany({
    where: {
      status: "scheduled",
      post: {
        status: { in: ["scheduled", "publishing"] },
        scheduledAt: { lte: new Date() },
      },
    },
    select: {
      id: true,
      idempotencyKey: true,
      post: { select: { scheduledAt: true } },
    },
    take: 500,
  });
  let enqueued = 0;
  for (const destination of due) {
    const ok = await enqueuePublish(
      destination.id,
      destination.post.scheduledAt ?? new Date(),
      destination.idempotencyKey,
    ).catch((error: unknown) => {
      console.warn(
        `[worker] sweep enqueue failed for ${destination.id}:`,
        error instanceof Error ? error.message : error,
      );
      return false;
    });
    if (ok) enqueued++;
  }
  if (enqueued > 0) {
    console.log(`[worker] sweep enqueued ${enqueued} due destination(s)`);
  }
  return enqueued;
}

async function main(): Promise<void> {
  if (!redisUrl()) {
    console.error(
      "[worker] REDIS_URL is not set. Set it in .env (e.g. redis://localhost:6379) and retry.",
    );
    process.exit(1);
  }

  const queue = getPublishQueue();
  if (!queue) {
    console.error("[worker] Could not create the publishing queue.");
    process.exit(1);
  }

  const worker = new Worker<PublishJobData>(
    PUBLISH_QUEUE_NAME,
    async (job: Job<PublishJobData>) => {
      if (job.name === "sweep") {
        await sweepDueDestinations();
        return { swept: true };
      }
      const outcome = await publishDestination(job.data.destinationId);
      console.log(
        `[worker] destination ${job.data.destinationId}: ${outcome.outcome}`,
      );
      return outcome;
    },
    { connection: createRedisConnection(), concurrency: 5 },
  );

  worker.on("failed", (job, error) => {
    console.warn(
      `[worker] job ${job?.id ?? "?"} (${job?.name ?? "?"}) failed: ${error.message}`,
    );
  });
  worker.on("error", (error) => {
    console.error("[worker] error:", error.message);
  });

  // Repeatable sweep (BullMQ job scheduler) + one immediate sweep.
  await queue.upsertJobScheduler(
    "sweep-repeat",
    { every: SWEEP_EVERY_MS },
    {
      name: "sweep",
      data: { destinationId: "" },
      opts: { removeOnComplete: true, removeOnFail: true },
    },
  );
  await sweepDueDestinations().catch((error: unknown) => {
    console.warn(
      "[worker] startup sweep failed:",
      error instanceof Error ? error.message : error,
    );
  });

  console.log(
    `[worker] listening on queue "${PUBLISH_QUEUE_NAME}" (concurrency 5, sweep every ${SWEEP_EVERY_MS / 1000}s)`,
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[worker] ${signal} received, shutting down…`);
    await worker.close().catch(() => undefined);
    await closePublishQueue();
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error: unknown) => {
  console.error(
    "[worker] fatal:",
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
