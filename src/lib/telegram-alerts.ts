import "server-only";
import { prisma } from "@/lib/db";
import { median } from "@/lib/analytics";
import {
  addDaysToDateKey,
  dateKeyInTimeZone,
  startOfDayUtc,
  zonedParts,
} from "@/lib/time";
import {
  formatDailyReport,
  sendTelegramAlert,
  telegramConfigFromEnv,
  viralMilestone,
} from "@/lib/telegram";

/**
 * Telegram daily report + viral-spike checks (Phase 1), driven from
 * the existing cron publish sweep. Dedupe/throttle via JobLog so the
 * every-minute sweep cannot spam: daily report once per Asia/Dhaka
 * date (after 08:00), viral check at most hourly, each milestone
 * alerted once per post insight. Inert without Telegram env vars.
 */

const TZ = "Asia/Dhaka";

async function alreadyLogged(type: string, refId: string): Promise<boolean> {
  const row = await prisma.jobLog.findFirst({
    where: { type, refId, status: "sent" },
    select: { id: true },
  });
  return Boolean(row);
}

async function logAlert(type: string, refId: string, ok: boolean, message: string) {
  await prisma.jobLog.create({
    data: { type, refId, status: ok ? "sent" : "failed", message },
  });
}

export async function runTelegramChecks(now = new Date()): Promise<{
  dailyReport: string;
  viralAlerts: number;
}> {
  if (!telegramConfigFromEnv()) {
    return { dailyReport: "skipped_unconfigured", viralAlerts: 0 };
  }
  let dailyReport = "skipped";
  const todayKey = dateKeyInTimeZone(now, TZ);
  const hour = zonedParts(now, TZ).hour;

  if (hour >= 8 && !(await alreadyLogged("telegram_daily", todayKey))) {
    const yesterdayKey = addDaysToDateKey(todayKey, -1);
    const yStart = startOfDayUtc(yesterdayKey, TZ);
    const tStart = startOfDayUtc(todayKey, TZ);
    const tEnd = startOfDayUtc(addDaysToDateKey(todayKey, 1), TZ);
    const [publishedYesterday, scheduledToday, failedOpen, openComments, openLeads] =
      await Promise.all([
        prisma.postDestination.count({
          where: { status: "published", publishedAt: { gte: yStart, lt: tStart } },
        }),
        prisma.post.count({
          where: {
            status: { in: ["scheduled", "publishing"] },
            scheduledAt: { gte: tStart, lt: tEnd },
          },
        }),
        prisma.postDestination.count({ where: { status: "failed" } }),
        prisma.comment.count({ where: { status: "open" } }),
        prisma.comment.count({ where: { status: "open", isLead: true } }),
      ]);
    const result = await sendTelegramAlert(
      formatDailyReport({
        dateKey: todayKey,
        publishedYesterday,
        scheduledToday,
        failedOpen,
        openComments,
        openLeads,
      }),
    );
    await logAlert(
      "telegram_daily",
      todayKey,
      result.ok,
      result.ok ? "Daily report sent." : `Daily report failed: ${result.error ?? "skipped"}`,
    );
    dailyReport = result.ok ? "sent" : "failed";
  }

  // Viral check at most hourly (gate row keyed by hour bucket).
  const hourBucket = `${todayKey}T${String(hour).padStart(2, "0")}`;
  let viralAlerts = 0;
  if (!(await alreadyLogged("telegram_viral_check", hourBucket))) {
    await logAlert("telegram_viral_check", hourBucket, true, "Viral check ran.");
    const insights = await prisma.postInsight.findMany({
      where: { engagement: { gte: 100 } },
      orderBy: { engagement: "desc" },
      take: 50,
      include: { client: { select: { name: true } } },
    });
    const med = median(insights.map((i) => i.engagement));
    for (const insight of insights) {
      const milestone = viralMilestone(insight.engagement, med);
      if (!milestone) continue;
      const refId = `${insight.id}:${milestone}`;
      if (await alreadyLogged("telegram_viral", refId)) continue;
      const result = await sendTelegramAlert(
        [
          `🔥 Viral spike — ${insight.client.name}`,
          `${insight.engagement.toLocaleString("en-US")} engagement (median post: ${med})`,
          (insight.title ?? "Untitled post").slice(0, 200),
          ...(insight.permalink ? [insight.permalink] : []),
        ].join("\n"),
      );
      await logAlert(
        "telegram_viral",
        refId,
        result.ok,
        result.ok ? `Viral alert ${milestone} sent.` : `Viral alert failed: ${result.error ?? "skipped"}`,
      );
      if (result.ok) viralAlerts++;
    }
  }

  return { dailyReport, viralAlerts };
}
