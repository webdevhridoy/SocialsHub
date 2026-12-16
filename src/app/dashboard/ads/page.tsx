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
 * Ads (M8) — safety-first, exact-design layout. Campaigns are always
 * created PAUSED; activation needs owner/admin + typing the exact
 * daily budget; the workspace daily cap is enforced server-side on
 * create and activate. Pause is manager+ so spend stops fast.
 * Shared ad accounts (one card for all brands) stay usable here.
 */

function Icon({ d, className = "h-5 w-5" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

const ICONS = {
  megaphone: "M3 11v3l4 1 2 5h2l-1.5-5L21 18V5L7 10H3zM21 9a4 4 0 0 1 0 6",
  wallet: "M3 7a2 2 0 0 1 2-2h13a1 1 0 0 1 1 1v2H5a2 2 0 0 0 0 4h14a1 1 0 0 1 1 1v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM16 15h.01",
  play: "M7 5l12 7-12 7z",
  pause: "M8 5v14M16 5v14",
  chart: "M5 20V10M12 20V4M19 20v-7",
  layers: "M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5",
  rocket: "M5 15c-1.5 1.2-2 5-2 5s3.8-.5 5-2M14 4c3-2 7-2 7-2s0 4-2 7l-7 7H7v-5l7-7zM9 12l3 3M15 9h.01",
  sync: "M20 12a8 8 0 1 1-2.3-5.6M20 3v4h-4",
  book: "M5 4h13v16H5zM5 4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2M9 8h6M9 12h6",
  bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 1 4 10c-.7.6-1 1.3-1 2H9c0-.7-.3-1.4-1-2a6 6 0 0 1 4-10z",
  check: "M5 12l4 4L19 6",
  calendar: "M5 5h14v15H5zM5 10h14M8 3v4M16 3v4",
};

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    active: "bg-emerald-100 text-emerald-800",
    paused: "bg-amber-100 text-amber-800",
    draft: "bg-slate-200 text-slate-600",
    failed: "bg-red-100 text-red-700",
    completed: "bg-slate-200 text-slate-600",
  };
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${styles[status] ?? styles.draft}`}>
      {status}
    </span>
  );
}

function StatCard({ icon, chip, label, value }: { icon: string; chip: string; label: string; value: string }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl bg-white p-5 shadow-[0_10px_30px_-18px_rgba(15,23,42,0.35)]">
      <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${chip}`}>
        <Icon d={icon} className="h-6 w-6" />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-600">{label}</p>
        <p className="truncate text-2xl font-extrabold tracking-tight text-slate-900">{value}</p>
      </div>
    </div>
  );
}

export default async function AdsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; msg?: string; boost?: string }>;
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
  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [campaigns, destinations, adAccounts] = await Promise.all([
    prisma.adCampaign.findMany({
      where: { workspaceId: workspace.id, clientId: client.id },
      orderBy: { createdAt: "desc" },
      include: {
        adAccount: { select: { name: true, currency: true } },
        adSets: { select: { dailyBudgetMinor: true, startAt: true, endAt: true } },
        insights: { select: { date: true, spendMinor: true, impressions: true, clicks: true, results: true } },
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
        post: {
          select: {
            title: true,
            postMedia: { take: 1, include: { media: { select: { url: true, type: true } } } },
          },
        },
        socialAccount: { select: { platform: true, name: true } },
      },
    }),
    prisma.adAccount.findMany({
      where: adAccountsForClientWhere(workspace.id, client.id),
      orderBy: { name: "asc" },
    }),
  ]);

  const activeCount = campaigns.filter((c) => c.status === "active").length;
  const pausedCount = campaigns.filter((c) => c.status === "paused").length;
  const spend30d = campaigns.reduce(
    (sum, c) => sum + c.insights.filter((i) => i.date >= since30d).reduce((s, i) => s + i.spendMinor, 0),
    0,
  );
  const boostList = destinations.slice(0, 8);

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-4">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white shadow">
          <Icon d={ICONS.megaphone} className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Ads – {client.name}</h1>
          <p className="mt-0.5 text-sm text-slate-600">
            Boost published posts, manage campaigns and control your ad spend. Every campaign is created{" "}
            <strong>PAUSED</strong> and spends ৳0 until an owner/admin activates it.
          </p>
        </div>
        {canManage ? (
          <div className="flex flex-wrap gap-2">
            <form action={syncAdAccountsAction}>
              <input type="hidden" name="clientId" value={client.id} />
              <input type="hidden" name="returnTo" value="/dashboard/ads" />
              <Button type="submit" variant="secondary">
                <Icon d={ICONS.sync} className="mr-1.5 h-4 w-4" /> Sync ad accounts
              </Button>
            </form>
            <form action={syncAdInsightsAction}>
              <input type="hidden" name="clientId" value={client.id} />
              <Button type="submit" variant="secondary">
                <Icon d={ICONS.chart} className="mr-1.5 h-4 w-4" /> Sync spend/results
              </Button>
            </form>
          </div>
        ) : null}
      </div>

      {params.msg ? (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{params.msg}</p>
      ) : null}
      {params.error ? (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{params.error}</p>
      ) : null}

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={ICONS.wallet} chip="bg-blue-100 text-blue-600" label="Daily Budget Cap" value={`${formatBDT(capMinor)} / day`} />
        <StatCard icon={ICONS.play} chip="bg-emerald-100 text-emerald-600" label="Active Campaigns" value={String(activeCount)} />
        <StatCard icon={ICONS.pause} chip="bg-violet-100 text-violet-600" label="Paused Campaigns" value={String(pausedCount)} />
        <StatCard icon={ICONS.chart} chip="bg-orange-100 text-orange-500" label="Total Spend (30 days)" value={formatBDT(spend30d)} />
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          {/* Budget cap */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-100 text-blue-600">
                  <Icon d={ICONS.wallet} className="h-6 w-6" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Workspace Daily Budget Cap</h2>
                  <p className="mt-1 max-w-md text-sm text-slate-600">
                    A hard limit on total ad spend for this workspace, enforced on the server when creating
                    AND activating campaigns. No campaign can exceed it.
                  </p>
                </div>
              </div>
              {isOwner ? (
                <form action={updateBudgetCapAction} className="flex items-end gap-2">
                  <input type="hidden" name="clientId" value={client.id} />
                  <div>
                    <Label htmlFor="dailyCap">New cap (BDT/day, owner only)</Label>
                    <Input id="dailyCap" name="dailyCap" inputMode="decimal" defaultValue={String(capMinor / 100)} required className="w-44" />
                  </div>
                  <Button type="submit">Update Cap</Button>
                </form>
              ) : (
                <p className="text-sm text-slate-500">Owner only can change the cap.</p>
              )}
            </div>
          </Card>

          {/* Campaigns */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-100 text-blue-600">
                  <Icon d={ICONS.layers} className="h-6 w-6" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Campaigns</h2>
                  <p className="mt-0.5 text-sm text-slate-600">Manage and monitor ad campaigns for {client.name}.</p>
                </div>
              </div>
              <Link href="#boost-form" className="rounded-full bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow transition hover:bg-blue-500">
                + Create Campaign
              </Link>
            </div>

            {campaigns.length === 0 ? (
              <div className="mt-5 rounded-2xl border border-blue-200 bg-blue-50/40 px-6 py-10 text-center">
                <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-blue-100 text-blue-600">
                  <Icon d={ICONS.megaphone} className="h-7 w-7" />
                </span>
                <h3 className="mt-4 text-lg font-bold text-slate-900">No campaigns yet</h3>
                <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
                  Boost a published post or create a new campaign to get started. It will be created PAUSED.
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-3">
                  <Link href="#boost-list" className="rounded-full bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow transition hover:bg-blue-500">
                    Boost a Post
                  </Link>
                  <Link href="#boost-form" className="rounded-full border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
                    + Create Campaign
                  </Link>
                </div>
              </div>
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
                      const dailyMinor = campaign.adSets.reduce((sum, s) => sum + s.dailyBudgetMinor, 0);
                      const firstSet = campaign.adSets[0];
                      const days =
                        firstSet?.endAt && firstSet.startAt
                          ? Math.max(1, Math.round((firstSet.endAt.getTime() - firstSet.startAt.getTime()) / (24 * 60 * 60 * 1000)))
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
                              {firstSet?.endAt ? ` · ends ${formatDateTimeInTimeZone(firstSet.endAt, timeZone)}` : ""}
                            </p>
                            {campaign.error ? <p className="mt-1 max-w-md text-xs text-red-600">{campaign.error}</p> : null}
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
                                <p className="text-xs text-slate-500">Owner/admin activates (budget confirmation required).</p>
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

          {/* Boost list */}
          <Card>
            <div id="boost-list" className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-100 text-blue-600">
                  <Icon d={ICONS.rocket} className="h-6 w-6" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Boost a Published Post</h2>
                  <p className="mt-0.5 text-sm text-slate-600">Turn your best organic posts into ads with a few clicks.</p>
                </div>
              </div>
              <Link href="/dashboard/ads" className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
                <Icon d={ICONS.sync} className="h-4 w-4" /> Refresh list
              </Link>
            </div>

            {!canManage ? (
              <p className="mt-4 text-sm text-slate-600">Your role can view ads but not create campaigns (manager+ required).</p>
            ) : adAccounts.length === 0 ? (
              <p className="mt-4 text-sm text-slate-600">
                No ad account is assigned to {client.name} or shared with all brands yet. Click{" "}
                <strong>Sync ad accounts</strong> above (or reconnect Meta from the{" "}
                <Link href="/dashboard/accounts" className="font-semibold text-brand-700 hover:underline">Accounts page</Link>),
                then assign the ad account to this client — or share one card with all brands — on the Accounts page.
              </p>
            ) : boostList.length === 0 ? (
              <p className="mt-4 text-sm text-slate-600">
                No published posts for {client.name} yet. Publish a post first (Composer → approve → schedule), then boost it here.
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-slate-100">
                {boostList.map((d) => {
                  const thumb = d.post.postMedia[0]?.media;
                  return (
                    <li key={d.id} className="flex flex-wrap items-center gap-4 py-3">
                      {thumb?.type === "image" ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={thumb.url} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" />
                      ) : (
                        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-600">
                          <Icon d={ICONS.rocket} className="h-6 w-6" />
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-slate-900">{d.post.title}</p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                          <Icon d={ICONS.calendar} className="h-3.5 w-3.5" />
                          {d.publishedAt ? formatDateTimeInTimeZone(d.publishedAt, timeZone) : "Published"}
                          {" · "}
                          {d.socialAccount.platform} ({d.socialAccount.name})
                        </p>
                      </div>
                      <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">Published</span>
                      <Link
                        href={`/dashboard/ads?boost=${d.id}#boost-form`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-blue-300 bg-white px-4 py-2 text-sm font-semibold text-blue-700 transition hover:bg-blue-50"
                      >
                        <Icon d={ICONS.rocket} className="h-4 w-4" /> Boost Post
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        {/* Right rail */}
        <div className="space-y-5">
          <Card>
            <div className="flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <span className="text-blue-600"><Icon d="M8 12a4 4 0 1 1 4-4M16 12a4 4 0 1 0-4 4M8 8c2 0 6 8 8 8" className="h-6 w-6" /></span>
                Meta Ads Account
              </h2>
              {adAccounts.length > 0 ? (
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">Connected</span>
              ) : (
                <span className="rounded-full bg-slate-200 px-3 py-1 text-xs font-semibold text-slate-600">Not connected</span>
              )}
            </div>
            {adAccounts.length > 0 ? (
              <ul className="mt-3 space-y-2 text-sm text-slate-600">
                {adAccounts.map((a) => (
                  <li key={a.id} className="rounded-xl bg-slate-50 px-3 py-2">
                    <span className="font-semibold text-slate-900">{a.name}</span>{" "}
                    <span className="text-xs text-slate-500">
                      act_{a.providerAccountId} · {a.currency}
                      {a.shared ? " · shared with all brands" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-slate-600">
                No ad account assigned to {client.name} or shared with all brands yet.
              </p>
            )}
            <p className="mt-3 text-sm text-slate-600">Ad campaigns are managed through your connected Meta account.</p>
            <Link href="/dashboard/accounts" className="mt-2 inline-block text-sm font-semibold text-blue-700 hover:underline">
              Manage connection →
            </Link>
          </Card>

          <Card>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-100 text-blue-600">
                <Icon d={ICONS.book} className="h-5 w-5" />
              </span>
              Quick Guide
            </h2>
            <ol className="mt-4 space-y-3">
              {[
                "Connect your Meta ad account",
                "Set a daily budget cap",
                "Boost a published post or create a campaign",
                "Monitor results in Analytics",
              ].map((step, i) => (
                <li key={step} className="flex items-center gap-3 text-sm font-medium text-slate-700">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-700">
                    {i + 1}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
          </Card>

          <div className="rounded-2xl bg-gradient-to-br from-violet-100 via-blue-50 to-white p-5 shadow-[0_10px_30px_-18px_rgba(15,23,42,0.35)]">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-200 text-violet-700">
                <Icon d={ICONS.bulb} className="h-5 w-5" />
              </span>
              Tips for Better Results
            </h2>
            <ul className="mt-4 space-y-3 text-sm text-slate-700">
              {[
                "Use high-quality images or short videos.",
                "Write a clear and benefit-focused message.",
                "Test different audiences and creatives.",
              ].map((tip) => (
                <li key={tip} className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white">
                    <Icon d={ICONS.check} className="h-3 w-3" />
                  </span>
                  {tip}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Boost form */}
      {canManage && adAccounts.length > 0 && destinations.length > 0 ? (
        <Card>
          <div id="boost-form" className="scroll-mt-24">
            <h2 className="text-base font-bold text-slate-900">Create campaign — boost details</h2>
            <p className="mt-0.5 text-sm text-slate-600">
              Review the budget below. The campaign is created PAUSED and spends ৳0 until activation.
            </p>
            <div className="mt-4">
              <BoostForm
                clientId={client.id}
                capMinor={capMinor}
                initialDestinationId={params.boost}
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
          </div>
        </Card>
      ) : null}
    </div>
  );
}
