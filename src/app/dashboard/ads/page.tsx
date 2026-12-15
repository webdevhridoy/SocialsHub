import Link from "next/link";
import { prisma } from "@/lib/db";
import { MANAGER_ROLES, OWNER_ADMIN_ROLES, getActiveContext } from "@/lib/tenant";
import {
  activateCampaignAction,
  pauseCampaignAction,
  syncAdAccountsAction,
  syncAdInsightsAction,
  updateBudgetCapAction,
} from "@/lib/actions/ads-actions";
import { OBJECTIVE_LABELS, adAccountsForClientWhere, formatBDT, maxSpendMinor, type AdObjective } from "@/lib/ads";
import { formatDateTimeInTimeZone } from "@/lib/time";
import { BoostForm } from "@/components/boost-form";
import { Button, Card, Input, Label } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

/**
 * Ads (M8) — safety-first. Campaigns are always created PAUSED;
 * activation needs owner/admin + typing the exact daily budget;
 * the workspace daily cap is enforced server-side on create and
 * activate. Pause is manager+ so spend can always be stopped fast.
 */

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    active: "bg-emerald-100 text-emerald-800",
    paused: "bg-amber-100 text-amber-800",
    draft: "bg-slate-200 text-slate-600",
    failed: "bg-red-100 text-red-700",
    completed: "bg-slate-200 text-slate-600",
  };
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${styles[status] ?? styles.draft}`}
    >
      {status}
    </span>
  );
}

export default async function AdsPage({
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
        <h1 className="text-2xl font-extrabold tracking-tight">Ads</h1>
        <Card>
          <p className="text-sm text-slate-600">
            Add a client first — ads are managed one brand at a time.{" "}
            <Link href="/dashboard/clients" className="font-semibold text-brand-700 hover:underline">
              Go to Clients
            </Link>
          </p>
        </Card>
      </div>
    );
  }

  const canManage = MANAGER_ROLES.includes(membership.role);
  const canActivate = OWNER_ADMIN_ROLES.includes(membership.role);
  const isOwner = membership.role === "owner";
  const capMinor = workspace.maxDailyAdBudgetMinor;
  const timeZone = client.timezone;

  const [campaigns, destinations, adAccounts] = await Promise.all([
    prisma.adCampaign.findMany({
      where: { workspaceId: workspace.id, clientId: client.id },
      orderBy: { createdAt: "desc" },
      include: {
        adAccount: { select: { name: true, currency: true } },
        adSets: { select: { dailyBudgetMinor: true, startAt: true, endAt: true } },
        insights: { select: { spendMinor: true, impressions: true, clicks: true, results: true } },
      },
    }),
    prisma.postDestination.findMany({
      where: {
        status: "published",
        externalPostId: { not: null },
        post: { workspaceId: workspace.id, clientId: client.id },
      },
      orderBy: { publishedAt: "desc" },
      take: 50,
      include: {
        post: { select: { title: true } },
        socialAccount: { select: { platform: true, name: true } },
      },
    }),
    prisma.adAccount.findMany({
      where: adAccountsForClientWhere(workspace.id, client.id),
      orderBy: { name: "asc" },
    }),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Ads — {client.name}</h1>
          <p className="text-sm text-slate-600">
            Boost published posts. Every campaign is created <strong>PAUSED</strong>{" "}
            and spends ৳0 until an owner/admin activates it with budget confirmation.
          </p>
        </div>
        {canManage ? (
          <div className="flex flex-wrap gap-2">
            <form action={syncAdAccountsAction}>
              <input type="hidden" name="clientId" value={client.id} />
              <input type="hidden" name="returnTo" value="/dashboard/ads" />
              <Button type="submit" variant="secondary">Sync ad accounts</Button>
            </form>
            <form action={syncAdInsightsAction}>
              <input type="hidden" name="clientId" value={client.id} />
              <Button type="submit" variant="secondary">Sync spend/results</Button>
            </form>
          </div>
        ) : null}
      </div>

      {params.msg ? (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          {params.msg}
        </p>
      ) : null}
      {params.error ? (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {params.error}
        </p>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Workspace daily budget cap: {formatBDT(capMinor)}/day
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Hard limit enforced on the server when creating AND activating
              campaigns. No campaign in this workspace can exceed it.
            </p>
          </div>
          {isOwner ? (
            <form action={updateBudgetCapAction} className="flex items-end gap-2">
              <input type="hidden" name="clientId" value={client.id} />
              <div>
                <Label htmlFor="dailyCap">New cap (BDT/day, owner only)</Label>
                <Input
                  id="dailyCap"
                  name="dailyCap"
                  inputMode="decimal"
                  placeholder={String(capMinor / 100)}
                  required
                />
              </div>
              <Button type="submit" variant="secondary">Update cap</Button>
            </form>
          ) : null}
        </div>
      </Card>

      <Card>
        <h2 className="text-base font-semibold text-slate-900">Campaigns</h2>
        {campaigns.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">
            No campaigns yet for {client.name}. Boost a published post below — it
            will be created PAUSED.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2 pr-3">Campaign</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Budget/day</th>
                  <th className="py-2 pr-3">Max spend</th>
                  <th className="py-2 pr-3">Spend</th>
                  <th className="py-2 pr-3">Impr.</th>
                  <th className="py-2 pr-3">Clicks</th>
                  <th className="py-2 pr-3">Results</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((campaign) => {
                  const dailyMinor = campaign.adSets.reduce(
                    (sum, s) => sum + s.dailyBudgetMinor,
                    0,
                  );
                  const firstSet = campaign.adSets[0];
                  const days =
                    firstSet?.endAt && firstSet.startAt
                      ? Math.max(
                          1,
                          Math.round(
                            (firstSet.endAt.getTime() - firstSet.startAt.getTime()) /
                              (24 * 60 * 60 * 1000),
                          ),
                        )
                      : 1;
                  const spend = campaign.insights.reduce((s, i) => s + i.spendMinor, 0);
                  const impressions = campaign.insights.reduce((s, i) => s + i.impressions, 0);
                  const clicks = campaign.insights.reduce((s, i) => s + i.clicks, 0);
                  const results = campaign.insights.reduce((s, i) => s + i.results, 0);
                  return (
                    <tr key={campaign.id} className="border-b border-slate-100 align-top">
                      <td className="py-3 pr-3">
                        <p className="font-semibold text-slate-900">{campaign.name}</p>
                        <p className="text-xs text-slate-500">
                          {OBJECTIVE_LABELS[campaign.objective as AdObjective] ?? campaign.objective}
                          {" · "}
                          {campaign.adAccount.name}
                          {firstSet?.endAt
                            ? ` · ends ${formatDateTimeInTimeZone(firstSet.endAt, timeZone)}`
                            : ""}
                        </p>
                        {campaign.error ? (
                          <p className="mt-1 max-w-md text-xs text-red-600">{campaign.error}</p>
                        ) : null}
                      </td>
                      <td className="py-3 pr-3"><StatusBadge status={campaign.status} /></td>
                      <td className="py-3 pr-3">{formatBDT(dailyMinor)}</td>
                      <td className="py-3 pr-3">{formatBDT(maxSpendMinor(dailyMinor, days))}</td>
                      <td className="py-3 pr-3">{formatBDT(spend)}</td>
                      <td className="py-3 pr-3">{impressions.toLocaleString("en-US")}</td>
                      <td className="py-3 pr-3">{clicks.toLocaleString("en-US")}</td>
                      <td className="py-3 pr-3">{results.toLocaleString("en-US")}</td>
                      <td className="py-3">
                        <div className="space-y-2">
                          {campaign.status === "paused" && canActivate ? (
                            <form action={activateCampaignAction} className="flex items-center gap-2">
                              <input type="hidden" name="campaignId" value={campaign.id} />
                              <Input
                                name="confirmBudget"
                                inputMode="decimal"
                                required
                                placeholder={`Type ${dailyMinor / 100} to activate`}
                                aria-label={`Type the exact daily budget ${formatBDT(dailyMinor)} to activate`}
                                className="w-44"
                              />
                              <Button type="submit">Activate</Button>
                            </form>
                          ) : null}
                          {campaign.status === "paused" && !canActivate ? (
                            <p className="text-xs text-slate-500">
                              Owner/admin activates (budget confirmation required).
                            </p>
                          ) : null}
                          {(campaign.status === "active" || campaign.status === "paused") && canManage ? (
                            <form action={pauseCampaignAction}>
                              <input type="hidden" name="campaignId" value={campaign.id} />
                              <Button type="submit" variant="secondary">Pause</Button>
                            </form>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <h2 className="text-base font-semibold text-slate-900">Boost a published post</h2>
        {!canManage ? (
          <p className="mt-3 text-sm text-slate-600">
            Your role can view ads but not create campaigns (manager+ required).
          </p>
        ) : adAccounts.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">
            No ad account is assigned to {client.name} or shared with all brands yet. Click{" "}
            <strong>Sync ad accounts</strong> above (or reconnect Meta from the{" "}
            <Link href="/dashboard/accounts" className="font-semibold text-brand-700 hover:underline">
              Accounts page
            </Link>{" "}
            — ad accounts are discovered during connect, after granting{" "}
            <code>ads_read</code>/<code>ads_management</code>), then assign the ad
            account to this client on the Accounts page.
          </p>
        ) : destinations.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">
            No published posts for {client.name} yet. Publish a post first
            (Composer → approve → schedule), then boost it here.
          </p>
        ) : (
          <div className="mt-4">
            <BoostForm
              clientId={client.id}
              capMinor={capMinor}
              destinations={destinations.map((d) => ({
                id: d.id,
                label: `${d.post.title} — ${d.socialAccount.platform} (${d.socialAccount.name})${
                  d.publishedAt ? ` · ${formatDateTimeInTimeZone(d.publishedAt, timeZone)}` : ""
                }`,
              }))}
              adAccounts={adAccounts.map((a) => ({
                id: a.id,
                label: `${a.name} (act_${a.providerAccountId}, ${a.currency})${a.shared ? " · shared with all brands" : ""}`,
              }))}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
