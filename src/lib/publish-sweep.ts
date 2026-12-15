import { prisma } from "./db";
import { publishDestination, type PublishOutcome } from "./publishing";

/**
 * Cron publishing sweep (Neon+Vercel deployment).
 *
 * The BullMQ worker (src/worker) cannot run on Vercel, so scheduled
 * publishing there is driven by hitting /api/cron/publish on a timer
 * (Vercel Cron daily on Hobby, or an external scheduler such as
 * cron-job.org every few minutes). This sweep is the cron equivalent
 * of the worker's 60s DB sweep, except it publishes inline instead
 * of enqueueing:
 *
 * - Finds due destinations (scheduled, post scheduled/publishing,
 *   scheduledAt <= now), oldest first, bounded batch.
 * - Calls the same publishDestination() core as the worker, so the
 *   DB claim still guarantees exactly-once even if a cron tick, the
 *   worker, and a manual retry race each other.
 * - Retryable failures: publishDestination returns the destination
 *   to `scheduled` and rethrows (for BullMQ backoff in worker mode);
 *   here we catch per destination and count it as `retrying` — the
 *   next cron tick is the retry, until max attempts marks it failed.
 *
 * Sequential on purpose: bounded batch + one Meta call at a time
 * keeps a serverless invocation well inside its time limit.
 */

export const CRON_PUBLISH_BATCH_LIMIT = 20;

export interface PublishSweepSummary {
  due: number;
  published: number;
  alreadyPublished: number;
  skipped: number;
  failed: number;
  retrying: number;
  results: { destinationId: string; outcome: string }[];
  telegram?: { dailyReport: string; viralAlerts: number };
}

export interface PublishSweepDeps {
  listDueDestinationIds: (limit: number, now: Date) => Promise<string[]>;
  publish: (destinationId: string) => Promise<PublishOutcome>;
  /** Daily-report + viral checks; default runs Telegram checks. */
  telegramChecks?: (now: Date) => Promise<{ dailyReport: string; viralAlerts: number }>;
  limit?: number;
  now?: () => Date;
}

async function listDueDestinationIds(
  limit: number,
  now: Date,
): Promise<string[]> {
  const due = await prisma.postDestination.findMany({
    where: {
      status: "scheduled",
      post: {
        status: { in: ["scheduled", "publishing"] },
        scheduledAt: { lte: now },
      },
    },
    orderBy: { post: { scheduledAt: "asc" } },
    select: { id: true },
    take: limit,
  });
  return due.map((destination) => destination.id);
}

export async function runPublishSweep(
  deps: Partial<PublishSweepDeps> = {},
): Promise<PublishSweepSummary> {
  const limit = deps.limit ?? CRON_PUBLISH_BATCH_LIMIT;
  const now = (deps.now ?? (() => new Date()))();
  const listDue = deps.listDueDestinationIds ?? listDueDestinationIds;
  const publish = deps.publish ?? ((id: string) => publishDestination(id));

  const ids = (await listDue(limit, now)).slice(0, limit);
  const summary: PublishSweepSummary = {
    due: ids.length,
    published: 0,
    alreadyPublished: 0,
    skipped: 0,
    failed: 0,
    retrying: 0,
    results: [],
  };

  for (const destinationId of ids) {
    try {
      const outcome = await publish(destinationId);
      summary.results.push({ destinationId, outcome: outcome.outcome });
      if (outcome.outcome === "published") summary.published++;
      else if (outcome.outcome === "already_published") {
        summary.alreadyPublished++;
      } else if (outcome.outcome === "failed") summary.failed++;
      else summary.skipped++;
    } catch {
      // Retryable provider failure: destination is back to
      // `scheduled` with attempts incremented; next tick retries.
      summary.retrying++;
      summary.results.push({ destinationId, outcome: "retrying" });
    }
  }

  // Telegram daily report + viral spike (Phase 1): deduped/throttled
  // inside runTelegramChecks, inert without env vars, never fails sweep.
  try {
    const checks =
      deps.telegramChecks ??
      (async (at: Date) => (await import("./telegram-alerts")).runTelegramChecks(at));
    summary.telegram = await checks(now);
  } catch {
    summary.telegram = { dailyReport: "failed", viralAlerts: 0 };
  }

  return summary;
}
