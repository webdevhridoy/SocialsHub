import Link from "next/link";
import { prisma } from "@/lib/db";
import { EDITOR_ROLES, MANAGER_ROLES, getActiveContext } from "@/lib/tenant";
import { AUTONOMY_DESCRIPTIONS, type WeeklyPlanItem } from "@/lib/ai-agent";
import { isOpenAiConfigured, openAiModel } from "@/lib/openai";
import {
  approveAiTaskAction,
  boostSuggestionAction,
  rejectAiTaskAction,
  runWeeklyPlanAction,
  saveAiSettingsAction,
} from "@/lib/actions/ai-actions";
import { formatDateTimeInTimeZone } from "@/lib/time";
import { Button, Card, FieldError, Input, Label } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

const STATUS_STYLES: Record<string, string> = {
  proposed: "bg-amber-100 text-amber-800",
  approved: "bg-blue-100 text-blue-800",
  executed: "bg-emerald-100 text-emerald-800",
  rejected: "bg-slate-200 text-slate-500",
  failed: "bg-red-100 text-red-800",
};

/**
 * AI marketing agent (M9): per-client settings (autonomy 0-4),
 * weekly-plan generation, and human approval of proposed tasks.
 * AI output is validated + price-filtered before it is stored;
 * approving a plan creates in_review posts (direct scheduling only
 * at autonomy >= 3 with the approver's checkbox). Ads/spend/deletes/
 * DMs are always human-gated. Without OPENAI_API_KEY the agent uses
 * a clearly labeled deterministic template fallback.
 */
export default async function AgentPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; msg?: string }>;
}) {
  const params = await searchParams;
  const { workspace, client, membership } = await getActiveContext();

  if (!workspace || !membership) {
    return <p className="text-sm text-slate-600">No workspace selected.</p>;
  }
  if (!client) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-extrabold tracking-tight">AI Agent</h1>
        <Card>
          <p className="text-sm text-slate-600">
            Add a client first — the agent works one brand at a time.{" "}
            <Link href="/dashboard/clients" className="font-semibold text-brand-700 hover:underline">
              Go to Clients
            </Link>
          </p>
        </Card>
      </div>
    );
  }

  const canEdit = EDITOR_ROLES.includes(membership.role);
  const canManage = MANAGER_ROLES.includes(membership.role);
  const aiConfigured = isOpenAiConfigured();

  const [settingsRow, tasks, generationAgg] = await Promise.all([
    prisma.aiAgentSettings.findUnique({ where: { clientId: client.id } }),
    prisma.aiTask.findMany({
      where: { workspaceId: workspace.id, clientId: client.id },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.aiGeneration.aggregate({
      where: { workspaceId: workspace.id, clientId: client.id },
      _count: true,
      _sum: { costMinorUsd: true },
    }),
  ]);
  const settings = settingsRow ?? {
    autonomyLevel: 1,
    enabled: true,
    weeklyPostsTarget: 14,
    language: "bn",
  };
  const proposed = tasks.filter((t) => t.status === "proposed");
  const history = tasks.filter((t) => t.status !== "proposed");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">AI Agent — {client.name}</h1>
        <p className="mt-1 text-sm text-slate-600">
          Plans a week of content, drafts captions and replies. Everything is a
          proposal until a human approves — ads, spend, deletes and DMs are
          always human-gated.
        </p>
      </div>

      <FieldError message={params.error} />
      {params.msg ? (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{params.msg}</p>
      ) : null}

      {!aiConfigured ? (
        <Card className="border-amber-200 bg-amber-50">
          <p className="text-sm text-amber-900">
            <strong>Template fallback mode:</strong> no <code>OPENAI_API_KEY</code> is
            set on the server, so plans/captions/replies come from deterministic
            Bangla templates built from the brand profile — clearly labeled,
            no invented prices. Add <code>OPENAI_API_KEY</code> (and optionally{" "}
            <code>OPENAI_MODEL</code>, default gpt-4o-mini) to the server
            environment to enable AI generation. The key is server-only and
            never sent to the browser.
          </p>
        </Card>
      ) : (
        <p className="text-xs text-slate-500">
          AI model: {openAiModel()} · {generationAgg._count} generation(s) for this
          client · est. cost ${(generationAgg._sum.costMinorUsd ?? 0) / 100} USD
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card>
            <h2 className="text-base font-semibold text-slate-900">Run the agent</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              <form action={runWeeklyPlanAction}>
                <input type="hidden" name="clientId" value={client.id} />
                <Button type="submit" disabled={!canEdit || !settings.enabled}>
                  {aiConfigured ? "Generate weekly plan (AI)" : "Generate weekly plan (template)"}
                </Button>
              </form>
              <form action={boostSuggestionAction}>
                <input type="hidden" name="clientId" value={client.id} />
                <Button type="submit" variant="secondary" disabled={!canEdit || !settings.enabled}>
                  Suggest a boost (top post)
                </Button>
              </form>
            </div>
            {!settings.enabled ? (
              <p className="mt-2 text-sm text-slate-600">Agent is disabled in settings.</p>
            ) : null}
            {!canEdit ? (
              <p className="mt-2 text-sm text-slate-600">Your role is view-only here.</p>
            ) : null}
            <p className="mt-2 text-xs text-slate-500">
              Target {settings.weeklyPostsTarget} posts/week at queue times{" "}
              {client.queueTimes.join(", ")} ({client.timezone}). Approving a plan
              creates in-review posts for batch approval on the Calendar
              {settings.autonomyLevel >= 3
                ? "; at autonomy 3+ the approver may also schedule directly."
                : "."}
            </p>
          </Card>

          <Card>
            <h2 className="text-base font-semibold text-slate-900">
              Awaiting approval ({proposed.length})
            </h2>
            {proposed.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">
                Nothing proposed yet. Generate a weekly plan above.
              </p>
            ) : (
              <ul className="mt-4 space-y-5">
                {proposed.map((task) => {
                  const payload = task.payload as {
                    source?: string;
                    sourceNote?: string;
                    items?: WeeklyPlanItem[];
                    rationale?: string;
                  };
                  const items = payload.items ?? [];
                  return (
                    <li key={task.id} className="rounded-xl border border-slate-200 p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-slate-900">{task.title}</p>
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLES[task.status]}`}>
                          {task.status}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                          {payload.source === "openai" ? "AI generated" : task.type === "boost_suggestion" ? "from analytics" : "template fallback"}
                        </span>
                        <span className="text-xs text-slate-500">
                          {formatDateTimeInTimeZone(task.createdAt, client.timezone)}
                        </span>
                      </div>
                      {payload.sourceNote ? (
                        <p className="mt-1 text-xs text-amber-700">{payload.sourceNote}</p>
                      ) : null}
                      {payload.rationale ? (
                        <p className="mt-2 text-sm text-slate-700">{payload.rationale}</p>
                      ) : null}
                      {items.length > 0 ? (
                        <ol className="mt-3 space-y-2">
                          {items.map((item, i) => (
                            <li key={i} className="rounded-lg bg-slate-50 p-3 text-sm">
                              <p className="font-medium text-slate-800">
                                {i + 1}. {item.title}
                                {item.priceFlags?.length ? (
                                  <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-700">
                                    ⚠ invented price? {item.priceFlags.join(", ")} — check before approving
                                  </span>
                                ) : null}
                              </p>
                              <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-slate-600" lang="bn">
                                {item.captionBn}
                              </p>
                              <p className="mt-1 text-xs text-slate-500">
                                {item.hashtags.join(" ")}
                                {item.mediaSuggestion ? ` · Media: ${item.mediaSuggestion}` : ""}
                              </p>
                            </li>
                          ))}
                        </ol>
                      ) : null}
                      {canManage ? (
                        <div className="mt-3 flex flex-wrap items-center gap-3">
                          <form action={approveAiTaskAction} className="flex items-center gap-3">
                            <input type="hidden" name="taskId" value={task.id} />
                            {task.type === "weekly_plan" && settings.autonomyLevel >= 3 ? (
                              <label className="flex items-center gap-1.5 text-sm text-slate-700">
                                <input type="checkbox" name="schedule" className="h-4 w-4 accent-brand-600" />
                                Schedule directly (autonomy {settings.autonomyLevel})
                              </label>
                            ) : null}
                            <Button type="submit">
                              {task.type === "boost_suggestion" ? "Approve boost (paused-first)" : "Approve plan"}
                            </Button>
                          </form>
                          <form action={rejectAiTaskAction}>
                            <input type="hidden" name="taskId" value={task.id} />
                            <Button type="submit" variant="secondary">Reject</Button>
                          </form>
                        </div>
                      ) : (
                        <p className="mt-2 text-xs text-slate-500">Manager role required to approve.</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {history.length > 0 ? (
            <Card>
              <h2 className="text-base font-semibold text-slate-900">History</h2>
              <ul className="mt-3 space-y-2 text-sm">
                {history.map((task) => (
                  <li key={task.id} className="flex flex-wrap items-baseline gap-2">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLES[task.status]}`}>
                      {task.status}
                    </span>
                    <span className="font-medium text-slate-800">{task.title}</span>
                    <span className="text-xs text-slate-500">
                      {formatDateTimeInTimeZone(task.createdAt, client.timezone)}
                    </span>
                    {task.resultSummary ? (
                      <span className="w-full text-slate-600">{task.resultSummary}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <Card className="h-fit">
          <h2 className="text-base font-semibold text-slate-900">Agent settings</h2>
          <form action={saveAiSettingsAction} className="mt-4 space-y-4">
            <input type="hidden" name="clientId" value={client.id} />
            <div>
              <Label htmlFor="autonomyLevel">Autonomy level</Label>
              <select
                id="autonomyLevel"
                name="autonomyLevel"
                defaultValue={settings.autonomyLevel}
                disabled={!canManage}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {[0, 1, 2, 3, 4].map((level) => (
                  <option key={level} value={level}>
                    {level} — {AUTONOMY_DESCRIPTIONS[level]}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">
                Ads activation, spend, budget changes, deletes and DMs always
                need human approval — even at level 4.
              </p>
            </div>
            <div>
              <Label htmlFor="weeklyPostsTarget">Weekly posts target</Label>
              <Input
                id="weeklyPostsTarget"
                name="weeklyPostsTarget"
                type="number"
                min={1}
                max={35}
                defaultValue={settings.weeklyPostsTarget}
                disabled={!canManage}
              />
            </div>
            <div>
              <Label htmlFor="language">Language</Label>
              <select
                id="language"
                name="language"
                defaultValue={settings.language}
                disabled={!canManage}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="bn">Bangla (বাংলা)</option>
                <option value="banglish">Banglish</option>
                <option value="en">English</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                name="enabled"
                defaultChecked={settings.enabled}
                disabled={!canManage}
                className="h-4 w-4 accent-brand-600"
              />
              Agent enabled for {client.name}
            </label>
            {canManage ? (
              <Button type="submit">Save settings</Button>
            ) : (
              <p className="text-xs text-slate-500">Manager role required to change settings.</p>
            )}
          </form>
        </Card>
      </div>
    </div>
  );
}
