"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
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
import {
  allowedPricesFromContext,
  autonomyGate,
  buildBrandContextPrompt,
  captionInstruction,
  costEstimate,
  detectInventedPrices,
  parseCaptionSuggestion,
  parseReplySuggestion,
  parseWeeklyPlan,
  replyInstruction,
  templateCaption,
  templateReply,
  templateWeeklyPlan,
  validatePlanItems,
  weeklyPlanInstruction,
  type BrandContext,
  type CaptionSuggestion,
  type WeeklyPlanItem,
} from "@/lib/ai-agent";
import { chatJson, isOpenAiConfigured } from "@/lib/openai";
import { rateLimitAi } from "@/lib/rate-limit";
import { checkWorkspaceLimit } from "@/lib/usage";

/**
 * AI marketing agent actions (M9).
 *
 * AI output is untrusted: it is validated in ai-agent.ts, price-filtered,
 * stored as a PROPOSED AiTask, and only executed by a human approver
 * through the same tenant/role-checked logic as manual actions.
 * - saveSettings: manager+
 * - runWeeklyPlan: editor+ → proposed task (AI or labeled template fallback)
 * - approvePlan: manager+ → in_review posts (+ queue slots); direct
 *   scheduling only when autonomy >= 3 AND the approver ticks schedule.
 * - captionAssist / replySuggestion: editor+, return a draft, save/send nothing.
 * - boostSuggestion: editor+ → proposed task from the top post. Approving
 *   it records the decision and hands off to the Ads page, where the
 *   paused-boost creation + owner/admin activation gates (M8) apply —
 *   the agent never creates or activates ads itself.
 * Every step writes JobLog audit entries; model calls log AiGeneration.
 */

const AGENT_PATH = "/dashboard/agent";

function backTo(params: Record<string, string>): never {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  redirect(`${AGENT_PATH}?${search.toString()}`);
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

type ClientWithBrand = NonNullable<Awaited<ReturnType<typeof getClientForUser>>>;

async function loadClientById(clientId: string) {
  const user = await requireUser();
  const client = await getClientForUser(user.id, clientId);
  if (!client) throw new Error("Client not found in your workspaces.");
  return { user, client };
}

async function loadClient(formData: FormData) {
  return loadClientById(String(formData.get("clientId") ?? ""));
}

/**
 * M10 guardrails for AI generation: per-user rate limit (always) +
 * monthly plan limit on real AI generations (template fallback is
 * free and never counted). Returns an error message or null.
 */
async function aiGuardError(
  userId: string,
  workspaceId: string,
): Promise<string | null> {
  const limited = rateLimitAi(userId);
  if (!limited.ok) {
    return `Too many AI requests. Try again in ${limited.retryAfterSeconds}s.`;
  }
  if (isOpenAiConfigured()) {
    const check = await checkWorkspaceLimit(workspaceId, "aiPerMonth");
    if (!check.ok) return check.message;
  }
  return null;
}

export interface AgentSettingsView {
  autonomyLevel: number;
  enabled: boolean;
  weeklyPostsTarget: number;
  language: string;
}

async function getSettings(client: ClientWithBrand): Promise<AgentSettingsView> {
  const row = await prisma.aiAgentSettings.findUnique({ where: { clientId: client.id } });
  return row ?? { autonomyLevel: 1, enabled: true, weeklyPostsTarget: 14, language: "bn" };
}

async function buildContext(
  client: ClientWithBrand,
  settings: AgentSettingsView,
): Promise<BrandContext> {
  const [topPosts, openLeads] = await Promise.all([
    prisma.postInsight.findMany({
      where: { workspaceId: client.workspaceId, clientId: client.id },
      orderBy: { engagement: "desc" },
      take: 5,
      select: { title: true, engagement: true },
    }),
    prisma.comment.count({
      where: { workspaceId: client.workspaceId, clientId: client.id, isLead: true, status: "open" },
    }),
  ]);
  return {
    clientName: client.name,
    tagline: client.tagline,
    website: client.website,
    whatsapp: client.whatsapp,
    voice: client.brandProfile?.voice,
    audience: client.brandProfile?.audience,
    guidelines: client.brandProfile?.guidelines,
    restrictedTerms: client.brandProfile?.restrictedTerms,
    language: settings.language,
    weeklyPostsTarget: settings.weeklyPostsTarget,
    queueTimes: client.queueTimes,
    topPosts: topPosts
      .filter((p) => p.title)
      .map((p) => ({ title: (p.title as string).slice(0, 120), engagement: p.engagement })),
    openLeads,
  };
}

async function logGeneration(options: {
  client: ClientWithBrand;
  taskId?: string;
  purpose: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
}) {
  await prisma.aiGeneration.create({
    data: {
      workspaceId: options.client.workspaceId,
      clientId: options.client.id,
      taskId: options.taskId ?? null,
      model: options.model,
      purpose: options.purpose,
      promptTokens: options.promptTokens,
      completionTokens: options.completionTokens,
      costMinorUsd: costEstimate(
        options.model,
        options.promptTokens ?? 0,
        options.completionTokens ?? 0,
      ),
    },
  });
}

/** Flag invented prices on plan items; returns total flag count. */
function flagPrices(items: WeeklyPlanItem[], context: BrandContext): number {
  const allowed = allowedPricesFromContext(context);
  let count = 0;
  for (const item of items) {
    const flags = detectInventedPrices(
      `${item.captionBn}\n${item.captionIg ?? ""}`,
      allowed,
    );
    if (flags.length > 0) {
      item.priceFlags = flags;
      count += flags.length;
    }
  }
  return count;
}

export async function saveAiSettingsAction(formData: FormData) {
  const { user, client } = await loadClient(formData);
  await requireWorkspaceMember(user.id, client.workspaceId, MANAGER_ROLES);

  const autonomyLevel = Number(formData.get("autonomyLevel") ?? 1);
  const weeklyPostsTarget = Number(formData.get("weeklyPostsTarget") ?? 14);
  const language = String(formData.get("language") ?? "bn");
  const enabled = formData.get("enabled") === "on";

  if (!Number.isInteger(autonomyLevel) || autonomyLevel < 0 || autonomyLevel > 4) {
    backTo({ error: "Autonomy level must be 0-4." });
  }
  if (!Number.isInteger(weeklyPostsTarget) || weeklyPostsTarget < 1 || weeklyPostsTarget > 35) {
    backTo({ error: "Weekly posts target must be 1-35." });
  }
  if (!["bn", "en", "banglish"].includes(language)) {
    backTo({ error: "Language must be Bangla, English, or Banglish." });
  }

  const data = { autonomyLevel, weeklyPostsTarget, language, enabled };
  await prisma.aiAgentSettings.upsert({
    where: { clientId: client.id },
    create: { workspaceId: client.workspaceId, clientId: client.id, ...data },
    update: data,
  });
  await audit("ai_settings", client.id, "saved", `AI agent settings saved for ${client.name} (autonomy ${autonomyLevel}).`, {
    workspaceId: client.workspaceId,
    clientId: client.id,
    ...data,
    actorId: user.id,
  });
  revalidatePath(AGENT_PATH);
  backTo({ msg: "Agent settings saved." });
}

export async function runWeeklyPlanAction(formData: FormData) {
  const { user, client } = await loadClient(formData);
  await requireWorkspaceMember(user.id, client.workspaceId, EDITOR_ROLES);
  const settings = await getSettings(client);
  if (!settings.enabled) backTo({ error: "AI agent is disabled for this client (settings below)." });
  if (autonomyGate("draft_content", settings.autonomyLevel) === "blocked") {
    backTo({ error: "Autonomy settings block drafting." });
  }
  const guardError = await aiGuardError(user.id, client.workspaceId);
  if (guardError) backTo({ error: guardError });

  const context = await buildContext(client, settings);
  let items: WeeklyPlanItem[] | null = null;
  let source: "openai" | "template_fallback" = "template_fallback";
  let sourceNote = isOpenAiConfigured()
    ? ""
    : "No OPENAI_API_KEY set — deterministic template plan.";
  let generation: { model: string; promptTokens: number | null; completionTokens: number | null } | null = null;

  if (isOpenAiConfigured()) {
    const prompt = buildBrandContextPrompt(context, weeklyPlanInstruction(context));
    const result = await chatJson({ ...prompt, maxTokens: 6000 });
    if (result.ok) {
      generation = result;
      const parsed = parseWeeklyPlan(result.content, settings.weeklyPostsTarget);
      if (parsed.ok) {
        items = parsed.value;
        source = "openai";
      } else {
        sourceNote = `AI output failed validation (${parsed.errors[0]}) — template fallback used.`;
      }
    } else {
      sourceNote = `AI unavailable (${result.error}) — template fallback used.`;
    }
  }
  if (!items) items = templateWeeklyPlan(context);

  const priceFlagCount = flagPrices(items, context);
  const task = await prisma.aiTask.create({
    data: {
      workspaceId: client.workspaceId,
      clientId: client.id,
      type: "weekly_plan",
      status: "proposed",
      title: `Weekly plan — ${client.name} (${items.length} posts)`,
      payload: {
        source,
        sourceNote,
        autonomyLevel: settings.autonomyLevel,
        items,
      } as unknown as Prisma.InputJsonValue,
    },
  });
  if (generation) {
    await logGeneration({ client, taskId: task.id, purpose: "weekly_plan", ...generation });
  }
  await audit(
    "ai_weekly_plan",
    task.id,
    "proposed",
    `Weekly plan proposed for ${client.name}: ${items.length} posts via ${source}${priceFlagCount ? `, ${priceFlagCount} invented-price flag(s)` : ""}.`,
    { workspaceId: client.workspaceId, clientId: client.id, source, actorId: user.id },
  );
  revalidatePath(AGENT_PATH);
  backTo({
    msg:
      source === "openai"
        ? `AI weekly plan ready — ${items.length} posts awaiting approval.`
        : `Template weekly plan ready (fallback) — ${items.length} posts awaiting approval.`,
  });
}

async function loadTask(userId: string, taskId: string) {
  return prisma.aiTask.findFirst({
    where: { id: taskId, workspace: { members: { some: { userId } } } },
    include: { client: { include: { brandProfile: true, workspace: true } } },
  });
}

export async function approveAiTaskAction(formData: FormData) {
  const user = await requireUser();
  const taskId = String(formData.get("taskId") ?? "");
  const wantSchedule = formData.get("schedule") === "on";
  const task = await loadTask(user.id, taskId);
  if (!task) throw new Error("AI task not found in your workspaces.");
  await requireWorkspaceMember(user.id, task.workspaceId, MANAGER_ROLES);
  if (task.status !== "proposed") backTo({ error: "This task was already decided." });

  const client = task.client;
  const settings = await getSettings(client as ClientWithBrand);

  if (task.type === "boost_suggestion") {
    // Human decision recorded; actual paused-boost creation stays on
    // the Ads page under M8 gates (cap, PAUSED, owner/admin activation).
    const payload = task.payload as { suggestedDailyBudgetMinor?: number; durationDays?: number; postTitle?: string };
    const budget = payload.suggestedDailyBudgetMinor ?? 0;
    await prisma.aiTask.update({
      where: { id: task.id },
      data: {
        status: "approved",
        approvedById: user.id,
        executedAt: new Date(),
        resultSummary: `Approved. Create the PAUSED boost on the Ads page for "${payload.postTitle ?? "top post"}" at ৳${Math.round(budget / 100)}/day for ${payload.durationDays ?? 3} days, then owner/admin activates.`,
      },
    });
    await audit("ai_boost_approve", task.id, "approved", `Boost suggestion approved for ${client.name}; handed off to Ads page (paused-first).`, {
      workspaceId: task.workspaceId,
      clientId: client.id,
      actorId: user.id,
    });
    revalidatePath(AGENT_PATH);
    backTo({ msg: "Boost approved — create the paused campaign on the Ads page." });
  }

  if (task.type !== "weekly_plan") backTo({ error: "Only weekly plans and boost suggestions can be approved here." });

  // Re-validate the stored payload — never trust it blindly.
  const payload = task.payload as { items?: unknown };
  const parsed = validatePlanItems(payload.items);
  if (!parsed.ok) {
    await prisma.aiTask.update({
      where: { id: task.id },
      data: { status: "failed", resultSummary: `Stored plan failed re-validation: ${parsed.errors[0]}` },
    });
    backTo({ error: "Stored plan is invalid and was marked failed." });
  }
  const items = parsed.value;

  const schedule =
    wantSchedule &&
    settings.autonomyLevel >= 3 &&
    autonomyGate("schedule_approved", settings.autonomyLevel) === "allowed";
  const scheduleNote =
    wantSchedule && !schedule
      ? " Scheduling was requested but autonomy < 3, so posts went to batch review instead."
      : "";

  const [accounts, occupiedPosts] = await Promise.all([
    prisma.socialAccount.findMany({
      where: { workspaceId: task.workspaceId, clientId: client.id, status: "connected" },
      orderBy: [{ platform: "asc" }, { name: "asc" }],
    }),
    prisma.post.findMany({
      where: {
        workspaceId: task.workspaceId,
        clientId: client.id,
        status: { in: ["scheduled", "publishing"] },
        scheduledAt: { gt: new Date() },
      },
      select: { scheduledAt: true },
    }),
  ]);
  const slots = assignQueueSlots({
    count: items.length,
    queueTimes: client.queueTimes,
    timeZone: client.timezone,
    from: new Date(),
    occupied: occupiedPosts.map((p) => p.scheduledAt).filter((d): d is Date => Boolean(d)),
  });

  const toEnqueue: { id: string; idempotencyKey: string; at: Date }[] = [];
  await prisma.$transaction(async (tx) => {
    for (const [index, item] of items.entries()) {
      const postId = randomUUID();
      const scheduledAt = slots[index];
      await tx.post.create({
        data: {
          id: postId,
          workspaceId: task.workspaceId,
          clientId: client.id,
          createdById: user.id,
          title: item.title,
          baseCaption: item.captionBn,
          status: schedule ? "scheduled" : "in_review",
          scheduledAt,
        },
      });
      for (const account of accounts) {
        let caption =
          account.platform === "instagram" && item.captionIg ? item.captionIg : item.captionBn;
        const missingTags = item.hashtags.filter((t) => !caption.includes(t));
        if (missingTags.length > 0) caption = `${caption}\n\n${missingTags.join(" ")}`;
        const destination = await tx.postDestination.create({
          data: {
            postId,
            socialAccountId: account.id,
            caption,
            status: schedule ? "scheduled" : "pending",
            idempotencyKey: `${postId}:${account.id}`,
          },
        });
        if (schedule) {
          toEnqueue.push({ id: destination.id, idempotencyKey: destination.idempotencyKey, at: scheduledAt });
        }
      }
    }
    await tx.aiTask.update({
      where: { id: task.id },
      data: {
        status: "executed",
        approvedById: user.id,
        executedAt: new Date(),
        resultSummary:
          `Created ${items.length} post(s) ${schedule ? "scheduled into queue slots" : "in review with queue-slot times"} for ${accounts.length} account(s).` +
          scheduleNote +
          (accounts.length === 0 ? " No connected accounts — add destinations in the composer." : ""),
      },
    });
  });

  if (toEnqueue.length > 0) {
    const results = await Promise.allSettled(
      toEnqueue.map((d) => enqueuePublish(d.id, d.at, d.idempotencyKey)),
    );
    for (const result of results) {
      if (result.status === "rejected") {
        console.warn("[ai-agent] enqueue failed; worker sweep will recover:", result.reason);
      }
    }
  }
  await audit(
    "ai_plan_approve",
    task.id,
    schedule ? "scheduled" : "in_review",
    `Weekly plan approved for ${client.name}: ${items.length} posts ${schedule ? "scheduled" : "in review"}.`,
    { workspaceId: task.workspaceId, clientId: client.id, autonomyLevel: settings.autonomyLevel, actorId: user.id },
  );
  revalidatePath(AGENT_PATH);
  revalidatePath("/dashboard/calendar");
  revalidatePath("/dashboard/composer");
  backTo({
    msg: schedule
      ? `${items.length} posts approved and scheduled into queue slots.`
      : `${items.length} posts created in review — approve the batch on the Calendar page.${scheduleNote}`,
  });
}

export async function rejectAiTaskAction(formData: FormData) {
  const user = await requireUser();
  const task = await loadTask(user.id, String(formData.get("taskId") ?? ""));
  if (!task) throw new Error("AI task not found in your workspaces.");
  await requireWorkspaceMember(user.id, task.workspaceId, MANAGER_ROLES);
  if (task.status !== "proposed") backTo({ error: "This task was already decided." });
  await prisma.aiTask.update({
    where: { id: task.id },
    data: { status: "rejected", approvedById: user.id, executedAt: new Date() },
  });
  await audit("ai_task_reject", task.id, "rejected", `AI task "${task.title}" rejected.`, {
    workspaceId: task.workspaceId,
    clientId: task.clientId,
    actorId: user.id,
  });
  revalidatePath(AGENT_PATH);
  backTo({ msg: "Task rejected. Nothing was created." });
}

export interface AssistResult {
  ok: boolean;
  source: "openai" | "template_fallback";
  note?: string;
  priceFlags: string[];
  caption?: CaptionSuggestion;
  reply?: string;
}

/** Composer helper: returns a caption draft. Saves nothing. */
export async function captionAssistAction(
  clientId: string,
  topic: string,
): Promise<AssistResult> {
  const { user, client } = await loadClientById(clientId);
  await requireWorkspaceMember(user.id, client.workspaceId, EDITOR_ROLES);
  const guardError = await aiGuardError(user.id, client.workspaceId);
  if (guardError) {
    return { ok: false, source: "template_fallback", note: guardError, priceFlags: [] };
  }
  const settings = await getSettings(client);
  const context = await buildContext(client, settings);
  const allowed = allowedPricesFromContext(context);

  if (isOpenAiConfigured() && settings.enabled) {
    const prompt = buildBrandContextPrompt(context, captionInstruction(topic));
    const result = await chatJson({ ...prompt, maxTokens: 1200 });
    if (result.ok) {
      await logGeneration({ client, purpose: "caption", ...result });
      const parsed = parseCaptionSuggestion(result.content);
      if (parsed.ok) {
        return {
          ok: true,
          source: "openai",
          caption: parsed.value,
          priceFlags: detectInventedPrices(parsed.value.captionBn, allowed),
        };
      }
    }
  }
  const caption = templateCaption(context, topic);
  return {
    ok: true,
    source: "template_fallback",
    note: isOpenAiConfigured() ? "AI unavailable/invalid — template draft." : "No OPENAI_API_KEY — template draft.",
    caption,
    priceFlags: detectInventedPrices(caption.captionBn, allowed),
  };
}

/** Inbox helper: returns a reply draft for a comment. Sends nothing. */
export async function replySuggestionAction(commentId: string): Promise<AssistResult> {
  const user = await requireUser();
  const comment = await prisma.comment.findFirst({
    where: { id: commentId, workspace: { members: { some: { userId: user.id } } } },
    include: { client: { include: { brandProfile: true, workspace: true } } },
  });
  if (!comment) return { ok: false, source: "template_fallback", note: "Comment not found.", priceFlags: [] };
  await requireWorkspaceMember(user.id, comment.workspaceId, EDITOR_ROLES);
  const guardError = await aiGuardError(user.id, comment.workspaceId);
  if (guardError) {
    return { ok: false, source: "template_fallback", note: guardError, priceFlags: [] };
  }
  const client = comment.client as ClientWithBrand;
  const settings = await getSettings(client);
  const context = await buildContext(client, settings);
  const allowed = allowedPricesFromContext(context);

  if (isOpenAiConfigured() && settings.enabled) {
    const prompt = buildBrandContextPrompt(
      context,
      replyInstruction(comment.text, comment.authorName),
    );
    const result = await chatJson({ ...prompt, maxTokens: 600 });
    if (result.ok) {
      await logGeneration({ client, purpose: "reply_suggestion", ...result });
      const parsed = parseReplySuggestion(result.content);
      if (parsed.ok) {
        return {
          ok: true,
          source: "openai",
          reply: parsed.value.reply,
          priceFlags: detectInventedPrices(parsed.value.reply, allowed),
        };
      }
    }
  }
  const reply = templateReply(context);
  return {
    ok: true,
    source: "template_fallback",
    note: isOpenAiConfigured() ? "AI unavailable/invalid — template draft." : "No OPENAI_API_KEY — template draft.",
    reply,
    priceFlags: detectInventedPrices(reply, allowed),
  };
}

export async function boostSuggestionAction(formData: FormData) {
  const { user, client } = await loadClient(formData);
  await requireWorkspaceMember(user.id, client.workspaceId, EDITOR_ROLES);
  const settings = await getSettings(client);
  if (!settings.enabled) backTo({ error: "AI agent is disabled for this client." });
  const limited = rateLimitAi(user.id);
  if (!limited.ok) backTo({ error: `Too many AI requests. Try again in ${limited.retryAfterSeconds}s.` });

  const [top, workspace] = await Promise.all([
    prisma.postInsight.findFirst({
      where: {
        workspaceId: client.workspaceId,
        clientId: client.id,
        postDestination: { status: "published", externalPostId: { not: null } },
      },
      orderBy: { engagement: "desc" },
      include: { postDestination: { include: { post: { select: { title: true } } } } },
    }),
    prisma.workspace.findUnique({
      where: { id: client.workspaceId },
      select: { maxDailyAdBudgetMinor: true },
    }),
  ]);
  if (!top?.postDestination) {
    backTo({ error: "No published post with insights yet — sync analytics first, then ask for a boost suggestion." });
  }
  const cap = workspace?.maxDailyAdBudgetMinor ?? 500000;
  const suggestedDailyBudgetMinor = Math.min(30000, cap); // ৳300/day default, cap-clamped
  const postTitle = top.postDestination.post.title;
  const task = await prisma.aiTask.create({
    data: {
      workspaceId: client.workspaceId,
      clientId: client.id,
      type: "boost_suggestion",
      status: "proposed",
      title: `Boost suggestion — ${postTitle}`,
      payload: {
        postDestinationId: top.postDestinationId,
        postTitle,
        engagement: top.engagement,
        reach: top.reach,
        suggestedDailyBudgetMinor,
        durationDays: 3,
        rationale: `Highest engagement (${top.engagement}) among synced posts. Suggested ৳${Math.round(suggestedDailyBudgetMinor / 100)}/day for 3 days, created PAUSED on the Ads page; owner/admin activates.`,
      } as Prisma.InputJsonValue,
    },
  });
  await audit("ai_boost_suggest", task.id, "proposed", `Boost suggestion proposed for ${client.name}: "${postTitle}".`, {
    workspaceId: client.workspaceId,
    clientId: client.id,
    actorId: user.id,
  });
  revalidatePath(AGENT_PATH);
  backTo({ msg: "Boost suggestion ready below — approving it never spends; creation stays paused-first on Ads." });
}
