"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { syncAccountInsights } from "@/lib/meta-insights";
import { loadAnalytics } from "@/lib/analytics-data";
import { buildWeeklyReportMarkdown } from "@/lib/analytics";
import {
  EDITOR_ROLES,
  MANAGER_ROLES,
  getClientForUser,
  requireUser,
  requireWorkspaceMember,
} from "@/lib/tenant";

/**
 * Analytics actions (M7). Sync insights manager+; generate weekly
 * report editor+. Tenant isolation via getClientForUser + role gate;
 * every action writes a JobLog audit entry. Sync warnings (individual
 * metrics Meta would not provide) are surfaced honestly, not hidden.
 */

function backToAnalytics(formData: FormData, params: Record<string, string>): never {
  const search = new URLSearchParams();
  const range = String(formData.get("range") ?? "");
  if (range) search.set("range", range);
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  redirect(`/dashboard/analytics?${search.toString()}`);
}

async function audit(
  type: string,
  refId: string,
  status: string,
  message: string,
  metadata: Prisma.InputJsonValue,
) {
  await prisma.jobLog.create({ data: { type, refId, status, message, metadata } });
}

/** Sync Meta insights for all connected accounts of the active client. */
export async function syncInsightsAction(formData: FormData) {
  const user = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  const client = await getClientForUser(user.id, clientId);
  if (!client) throw new Error("Client not found in your workspaces.");
  await requireWorkspaceMember(user.id, client.workspaceId, MANAGER_ROLES);

  const accounts = await prisma.socialAccount.findMany({
    where: {
      workspaceId: client.workspaceId,
      clientId: client.id,
      status: "connected",
    },
    orderBy: { platform: "asc" },
  });
  if (accounts.length === 0) {
    backToAnalytics(formData, {
      error: "No connected accounts for this client. Connect Meta from the Accounts page first.",
    });
  }

  const results = [];
  for (const account of accounts) {
    results.push(await syncAccountInsights(account, client.timezone));
  }
  const dailyRows = results.reduce((sum, r) => sum + r.dailyRows, 0);
  const postRows = results.reduce((sum, r) => sum + r.postRows, 0);
  const failures = results.filter((r) => !r.ok);
  const warnings = results.flatMap((r) => r.warnings);

  await audit(
    "insights_sync",
    client.id,
    failures.length === 0 ? "synced" : "partial",
    `Insights sync for ${client.name}: ${dailyRows} daily row(s), ${postRows} post row(s), ${failures.length} account(s) failed, ${warnings.length} warning(s).`,
    {
      workspaceId: client.workspaceId,
      clientId: client.id,
      accounts: results.map((r) => ({
        name: r.accountName,
        ok: r.ok,
        dailyRows: r.dailyRows,
        postRows: r.postRows,
        warnings: r.warnings,
        error: r.error ?? null,
      })),
    },
  );
  revalidatePath("/dashboard/analytics");

  const summary = `Synced insights: ${dailyRows} daily row(s), ${postRows} post(s) from ${accounts.length} account(s).`;
  if (failures.length > 0) {
    backToAnalytics(formData, {
      msg: dailyRows + postRows > 0 ? summary : "",
      error: `Sync problems: ${failures
        .map((r) => `${r.accountName}: ${r.error ?? r.warnings[0] ?? "no data returned"}`)
        .join(" · ")}`,
    });
  }
  backToAnalytics(formData, {
    msg:
      warnings.length > 0
        ? `${summary} Some metrics were unavailable (${warnings.length} warning(s)) — see JobLog.`
        : summary,
  });
}

/** Generate and store this week's report (last 7 days) for the client. */
export async function generateWeeklyReportAction(formData: FormData) {
  const user = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  const client = await getClientForUser(user.id, clientId);
  if (!client) throw new Error("Client not found in your workspaces.");
  await requireWorkspaceMember(user.id, client.workspaceId, EDITOR_ROLES);

  const data = await loadAnalytics({
    workspaceId: client.workspaceId,
    clientId: client.id,
    timeZone: client.timezone,
    rangeDays: 7,
  });
  const content = buildWeeklyReportMarkdown({
    clientName: client.name,
    periodStartKey: data.startKey,
    periodEndKey: data.todayKey,
    kpis: data.kpis,
    postsPublished: data.postsPublished,
    commentsReceived: data.commentsReceived,
    leads: data.leads,
    topPosts: data.ranked,
    bestSlots: data.heatmap.topSlots,
    platformSplit: data.platformSplit,
  });

  const report = await prisma.report.create({
    data: {
      workspaceId: client.workspaceId,
      clientId: client.id,
      type: "weekly",
      periodStart: data.periodStartUtc,
      periodEnd: data.periodEndUtc,
      content,
      createdById: user.id,
    },
  });
  await audit(
    "weekly_report",
    report.id,
    "generated",
    `Weekly report generated for ${client.name} (${data.startKey} to ${data.todayKey}).`,
    { workspaceId: client.workspaceId, clientId: client.id },
  );
  revalidatePath("/dashboard/analytics");
  backToAnalytics(formData, { msg: "Weekly report generated below." });
}
