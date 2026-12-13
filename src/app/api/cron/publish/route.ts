import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyCronAuth } from "@/lib/deploy";
import { runPublishSweep } from "@/lib/publish-sweep";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Bounded batch (20) published sequentially; allow the full Hobby
// function window so a slow Meta call cannot truncate the sweep.
export const maxDuration = 60;

/**
 * Scheduled-publishing cron endpoint (Neon+Vercel deployment).
 *
 * Replaces the BullMQ worker where no always-on process exists:
 * each tick publishes due destinations inline via the same
 * exactly-once core the worker uses (see publish-sweep.ts).
 *
 * Auth: CRON_SECRET must be set, otherwise 503 (disabled — never
 * run unauthenticated). Callers send either
 * `Authorization: Bearer <CRON_SECRET>` (Vercel Cron does this
 * automatically) or `x-cron-secret: <CRON_SECRET>` (external
 * schedulers such as cron-job.org on the Hobby plan, where Vercel
 * Cron is daily-only; see vercel.json + docs/DEPLOYMENT.md).
 *
 * Comments/insights sync intentionally stay manual buttons; this
 * endpoint is publish-only.
 */
async function handle(request: Request) {
  const auth = verifyCronAuth({
    authorization: request.headers.get("authorization"),
    cronSecretHeader: request.headers.get("x-cron-secret"),
    secret: process.env.CRON_SECRET,
  });
  if (auth === "disabled") {
    return NextResponse.json(
      { ok: false, error: "CRON_SECRET is not set; cron publish is disabled." },
      { status: 503 },
    );
  }
  if (auth !== "ok") {
    return NextResponse.json(
      { ok: false, error: "Unauthorized." },
      { status: 401 },
    );
  }

  const startedAt = Date.now();
  try {
    const summary = await runPublishSweep();
    const durationMs = Date.now() - startedAt;
    // Audit trail; per-destination outcomes are already in JobLog.
    await prisma.jobLog
      .create({
        data: {
          type: "cron_publish",
          refId: "cron",
          status: "ok",
          message: `Cron publish sweep: ${summary.due} due, ${summary.published} published, ${summary.retrying} retrying, ${summary.failed} failed.`,
          metadata: { ...summary, durationMs },
        },
      })
      .catch(() => undefined);
    return NextResponse.json({ ok: true, ...summary, durationMs });
  } catch (error) {
    console.error(
      "[cron/publish] sweep failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { ok: false, error: "Publish sweep failed." },
      { status: 500 },
    );
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
