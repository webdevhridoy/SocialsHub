import { Queue } from "bullmq";
import IORedis from "ioredis";

/**
 * BullMQ publishing queue (M4).
 *
 * One job per PostDestination. The jobId is the destination's
 * idempotencyKey (sanitized: BullMQ custom ids cannot contain ":"),
 * so enqueueing the same destination twice — from the composer action
 * and from the worker sweep — produces a single job. Exactly-once
 * publishing itself is enforced in the DB (see publishing.ts); the
 * queue dedupe is just the first line of defence.
 *
 * If REDIS_URL is missing, enqueuePublish is a no-op with a warning:
 * scheduling a post must never fail because Redis is down. The worker
 * sweep re-enqueues due destinations from the DB once Redis is back.
 */

export const PUBLISH_QUEUE_NAME = "social-publishing";
export const MAX_PUBLISH_ATTEMPTS = 5;

export interface PublishJobData {
  destinationId: string;
}

let connection: IORedis | null = null;
let queue: Queue<PublishJobData> | null = null;
let warnedMissingRedis = false;

export function redisUrl(): string | null {
  const value = process.env.REDIS_URL?.trim();
  return value ? value : null;
}

export function createRedisConnection(): IORedis {
  const url = redisUrl();
  if (!url) throw new Error("REDIS_URL is not set.");
  // BullMQ requires maxRetriesPerRequest: null on blocking connections.
  return new IORedis(url, { maxRetriesPerRequest: null });
}

export function getPublishQueue(): Queue<PublishJobData> | null {
  if (!redisUrl()) return null;
  if (!queue) {
    connection = createRedisConnection();
    queue = new Queue<PublishJobData>(PUBLISH_QUEUE_NAME, { connection });
  }
  return queue;
}

/**
 * Enqueue a destination for publishing at `scheduledAt`.
 * Returns true if enqueued (or already queued), false if Redis is
 * not configured. Throws only on Redis errors — callers in request
 * paths should catch and rely on the worker sweep.
 */
export async function enqueuePublish(
  destinationId: string,
  scheduledAt: Date,
  idempotencyKey: string = destinationId,
): Promise<boolean> {
  const publishQueue = getPublishQueue();
  if (!publishQueue) {
    if (!warnedMissingRedis) {
      warnedMissingRedis = true;
      console.warn(
        "[queue] REDIS_URL is not set — publish jobs are not being enqueued. " +
          "The worker sweep will recover due posts once Redis is configured.",
      );
    }
    return false;
  }
  const delay = Math.max(0, scheduledAt.getTime() - Date.now());
  await publishQueue.add(
    "publish",
    { destinationId },
    {
      // BullMQ custom job ids cannot contain ":".
      jobId: idempotencyKey.replace(/:/g, "_"),
      delay,
      attempts: MAX_PUBLISH_ATTEMPTS,
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: { age: 7 * 24 * 3600 },
      removeOnFail: { age: 30 * 24 * 3600 },
    },
  );
  return true;
}

export async function closePublishQueue(): Promise<void> {
  await queue?.close().catch(() => undefined);
  queue = null;
  connection?.disconnect();
  connection = null;
}
