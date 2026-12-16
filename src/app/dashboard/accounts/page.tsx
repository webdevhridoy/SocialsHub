import {
  cancelPendingConnection,
  confirmPendingConnection,
  deleteSocialAccount,
  disconnectSocialAccount,
  enableCommentWebhooks,
  moveSocialAccount,
} from "@/lib/actions/social-account-actions";
import {
  assignAdAccountAction,
  syncAdAccountsAction,
  toggleSharedAdAccountAction,
} from "@/lib/actions/ads-actions";
import {
  SKIP_ASSIGNMENT,
  accountHealth,
  deleteDecision,
  suggestedClientId,
  type PendingAccount,
} from "@/lib/account-manager";
import { encryptionKeyStatus, isEncryptionConfigured } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { isMetaConfigured, metaConfigStatus } from "@/lib/providers/meta";
import { PROVIDER_STUBS } from "@/lib/providers/stubs";
import { MANAGER_ROLES, getActiveContext } from "@/lib/tenant";
import { Button, Card } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

const ERROR_MESSAGES: Record<string, string> = {
  meta_not_configured:
    "Meta is not configured yet. Add META_APP_ID, META_APP_SECRET, META_REDIRECT_URI and TOKEN_ENCRYPTION_KEY in Vercel env vars (see setup steps below), then redeploy.",
  meta_denied: "Meta connection was cancelled or denied. No accounts were connected.",
  invalid_state:
    "The connection link expired or was invalid. Please click Connect Meta and try again.",
  no_pages:
    "No Facebook Pages were found for that Meta account. Make sure you manage at least one Page and granted the requested permissions.",
  no_client: "Create or select a client first, then connect its accounts.",
  forbidden: "Only workspace owners, admins and managers can connect accounts.",
  reconnect_not_found:
    "That account was not found in the Meta login you used. Reconnect with the Facebook profile that manages this Page, or use Connect Meta to add it as new.",
  connect_failed:
    "Connecting to Meta failed. Check the app credentials and redirect URI, then try again.",
};

function formatDate(date: Date | null, timezone: string): string {
  if (!date) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  }).format(date);
}

function HealthBadge({ status, tokenExpiresAt }: { status: string; tokenExpiresAt: Date | null }) {
  const health = accountHealth(status, tokenExpiresAt);
  const styles: Record<string, string> = {
    connected: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-100",
    expiring_soon: "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-100",
    expired: "bg-red-50 text-red-700 ring-1 ring-inset ring-red-100",
    needs_reauthorization: "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-100",
    disconnected: "bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200",
  };
  const labels: Record<string, string> = {
    connected: "● Connected",
    expiring_soon: "Token expiring soon",
    expired: "Token expired — reconnect",
    needs_reauthorization: "Needs reconnect",
    disconnected: "Disconnected",
  };
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${styles[health]}`}
    >
      {labels[health]}
    </span>
  );
}

function PlatformIcon({ platform }: { platform: string }) {
  return (
    <span
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white ${
        platform === "facebook"
          ? "bg-gradient-to-br from-blue-500 to-blue-700"
          : "bg-gradient-to-br from-pink-500 via-rose-500 to-amber-500"
      }`}
      aria-hidden
    >
      {platform === "facebook" ? "f" : "◎"}
    </span>
  );
}

const selectClass =
  "w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-100 sm:w-auto";

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{
    pending?: string;
    error?: string;
    msg?: string;
  }>;
}) {
  const params = await searchParams;
  const { membership, workspace, client } = await getActiveContext();
  const configured = isMetaConfigured() && isEncryptionConfigured();
  const canManage = membership ? MANAGER_ROLES.includes(membership.role) : false;
  const timezone = client?.timezone ?? workspace?.timezone ?? "Asia/Dhaka";
  const clients = workspace?.clients ?? [];

  const accounts = workspace
    ? await prisma.socialAccount.findMany({
        where: { workspaceId: workspace.id },
        orderBy: [{ client: { name: "asc" } }, { platform: "asc" }, { name: "asc" }],
        select: {
          id: true,
          clientId: true,
          platform: true,
          externalId: true,
          name: true,
          username: true,
          profileUrl: true,
          status: true,
          tokenExpiresAt: true,
          lastSyncedAt: true,
          client: { select: { id: true, name: true } },
          _count: {
            select: {
              destinations: true,
              comments: true,
              accountInsights: true,
              postInsights: true,
            },
          },
        },
      })
    : [];

  const adAccounts = workspace
    ? await prisma.adAccount.findMany({
        where: { workspaceId: workspace.id },
        orderBy: { name: "asc" },
        include: { client: { select: { id: true, name: true } } },
      })
    : [];

  // Assignment picker: latest unexpired staged connection for this
  // workspace (survives refresh; expires after 30 minutes).
  const pending =
    workspace && canManage
      ? await prisma.pendingMetaConnection.findFirst({
          where: { workspaceId: workspace.id, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: "desc" },
        })
      : null;
  const pendingAccounts = (pending?.accounts ?? []) as unknown as PendingAccount[];
  const existingByKey = new Map(
    accounts.map((a) => [`${a.platform}:${a.externalId}`, a]),
  );

  const accountsByClient = new Map<string, typeof accounts>();
  for (const account of accounts) {
    const list = accountsByClient.get(account.clientId) ?? [];
    list.push(account);
    accountsByClient.set(account.clientId, list);
  }

  const activeCount = accounts.filter((a) => accountHealth(a.status, a.tokenExpiresAt) === "connected").length;
  const attentionCount = accounts.length - activeCount;
  const stats = [
    { label: "Connected accounts", value: accounts.length, chip: "bg-blue-50 text-blue-600", icon: "▦" },
    { label: "Ad account", value: adAccounts.length, chip: "bg-indigo-50 text-indigo-600", icon: "∞" },
    { label: "Active connections", value: activeCount, chip: "bg-emerald-50 text-emerald-600", icon: "✓" },
    { label: "Needs attention", value: attentionCount, chip: "bg-violet-50 text-violet-600", icon: "🔗" },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-xl text-white shadow">🔗</span>
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900">Connected Accounts &amp; Setup</h1>
            <p className="mt-0.5 text-sm text-slate-600">Manage your social media, ad accounts and platform integrations{client ? ` for ${client.name}` : ""}. Disconnect/delete only removes SocialsHub&apos;s connection — nothing is deleted on Meta.</p>
          </div>
        </div>
        {canManage && client ? (
          <form action={syncAdAccountsAction}>
            <input type="hidden" name="clientId" value={client.id} />
            <input type="hidden" name="returnTo" value="/dashboard/accounts" />
            <Button type="submit">↻ Sync all accounts</Button>
          </form>
        ) : null}
      </div>

      {params.msg ? <p className="rounded-2xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{params.msg}</p> : null}
      {params.error ? <p className="rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{ERROR_MESSAGES[params.error] ?? params.error}</p> : null}

      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-blue-50 via-indigo-50 to-blue-100 p-6 shadow-card">
        <h2 className="text-xl font-extrabold text-slate-900">Connect your social accounts</h2>
        <p className="mt-1 max-w-md text-sm text-slate-600">Link Facebook, Instagram and ad accounts to publish, manage comments, run ads and track performance — all in one place.</p>
        {canManage && client ? <a href="/api/meta/connect" className="mt-4 inline-block"><Button type="button">+ Connect Meta Account</Button></a> : null}
        <div aria-hidden className="pointer-events-none absolute -right-4 top-1/2 hidden -translate-y-1/2 items-center gap-3 md:flex">
          <span className="text-5xl font-bold text-blue-600">∞</span>
          <span className="flex h-20 w-28 items-center justify-center rounded-2xl bg-white text-3xl shadow">✓</span>
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-600 text-2xl font-extrabold text-white">f</span>
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-pink-500 to-amber-500 text-xl text-white">◎</span>
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-card">
            <span className={`flex h-11 w-11 items-center justify-center rounded-xl text-lg font-bold ${s.chip}`}>{s.icon}</span>
            <div><p className="text-2xl font-extrabold text-slate-900">{s.value}</p><p className="text-xs text-slate-500">{s.label}</p></div>
          </div>
        ))}
      </div>

      <nav className="flex flex-wrap gap-2" aria-label="Accounts sections">
        <a href="#connected" className="rounded-full bg-blue-600 px-4 py-2 text-sm font-semibold text-white">▦ Connected Accounts ({accounts.length})</a>
        <a href="#ad-accounts" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-card">📊 Ad Accounts ({adAccounts.length})</a>
        <a href="#integrations" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-card">🧩 Integrations &amp; More</a>
      </nav>
      {!configured ? (
        <Card>
          <h2 className="text-base font-semibold text-slate-900">
            Meta setup required (one-time)
          </h2>
          <ul className="mt-3 space-y-1 text-sm text-slate-700">
            {Object.entries(metaConfigStatus()).map(([name, present]) => (
              <li key={name}>
                {present ? "✅" : "❌"}{" "}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{name}</code>{" "}
                {present ? "is set" : "is missing or empty"}
              </li>
            ))}
            <li>
              {encryptionKeyStatus() === "valid" ? "✅" : "❌"}{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                TOKEN_ENCRYPTION_KEY
              </code>{" "}
              {encryptionKeyStatus() === "valid"
                ? "is valid"
                : encryptionKeyStatus() === "missing"
                  ? "is missing"
                  : "is set but invalid — it must be 44-character base64 (32 bytes)"}
            </li>
          </ul>
          <p className="mt-2 text-sm text-slate-600">
            Fix only the ❌ items in Vercel (Production), then redeploy. If no
            accounts are connected yet, replacing an invalid
            TOKEN_ENCRYPTION_KEY is safe — nothing is encrypted with it yet.
          </p>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-700">
            <li>
              Create an app at{" "}
              <a
                className="font-medium text-brand-600 underline"
                href="https://developers.facebook.com/apps"
                target="_blank"
                rel="noreferrer"
              >
                developers.facebook.com/apps
              </a>{" "}
              and add the <strong>Facebook Login</strong> product.
            </li>
            <li>
              In Facebook Login settings, add your Valid OAuth Redirect URI:{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                https://socialshub.vercel.app/api/meta/callback
              </code>
            </li>
            <li>
              Copy the App ID and App Secret into Vercel env vars as{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">META_APP_ID</code>,{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">META_APP_SECRET</code>,{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">META_REDIRECT_URI</code>{" "}
              — never paste secrets in chat.
            </li>
            <li>
              Set <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">TOKEN_ENCRYPTION_KEY</code>{" "}
              (44-character base64) in Vercel too.
            </li>
            <li>Redeploy, then click Connect Meta.</li>
          </ol>
        </Card>
      ) : null}

      {pending && pendingAccounts.length > 0 ? (
        <Card className="border-brand-300 ring-1 ring-brand-100">
          <h2 className="text-base font-semibold text-slate-900">
            Assign discovered accounts
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Meta found {pendingAccounts.length} account
            {pendingAccounts.length === 1 ? "" : "s"}. Choose which client/brand
            each belongs to — or &quot;Don&apos;t connect&quot;. Nothing is
            connected until you confirm. This session expires{" "}
            {formatDate(pending.expiresAt, timezone)}.
          </p>
          <form action={confirmPendingConnection} className="mt-4 space-y-3">
            <input type="hidden" name="pendingId" value={pending.id} />
            {pendingAccounts.map((account, index) => {
              const existing = existingByKey.get(
                `${account.platform}:${account.externalId}`,
              );
              return (
                <div
                  key={`${account.platform}:${account.externalId}`}
                  className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center"
                >
                  <PlatformIcon platform={account.platform} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {account.name}{" "}
                      <span className="font-normal capitalize text-slate-500">
                        · {account.platform}
                        {account.username ? ` · @${account.username}` : ""}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {existing
                        ? `Already connected under ${existing.client.name} — confirming refreshes its token${existing.clientId ? " (change the dropdown to move it)" : ""}.`
                        : "New account."}
                    </p>
                  </div>
                  <select
                    name={`assign_${index}`}
                    defaultValue={
                      existing?.clientId ??
                      suggestedClientId(account.name, account.username, clients) ??
                      pending.defaultClientId
                    }
                    aria-label={`Assign ${account.name} to a client`}
                    className={selectClass}
                  >
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    <option value={SKIP_ASSIGNMENT}>Don&apos;t connect</option>
                  </select>
                </div>
              );
            })}
            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="submit">Confirm assignments</Button>
            </div>
          </form>
          <form action={cancelPendingConnection} className="mt-2">
            <input type="hidden" name="pendingId" value={pending.id} />
            <Button type="submit" variant="secondary">
              Cancel — connect nothing
            </Button>
          </form>
        </Card>
      ) : null}

      <Card id="connected">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">👥 Social Accounts by Client</h2>
            <p className="mt-0.5 text-sm text-slate-500">Manage Facebook Pages, Instagram accounts and their comment + message webhooks for each client/brand.</p>
          </div>
          <span className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm text-slate-600">All clients</span>
        </div>
        <p className="mt-2 text-xs text-slate-500">New/reconnected Pages subscribe to comment + message webhooks automatically; earlier Pages need <strong>Webhooks</strong> once. Instagram webhooks are app-level (Meta dashboard <code>comments</code> + <code>messages</code> fields).</p>
        {accounts.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">No accounts connected yet. Click <strong>Connect Meta Account</strong>, then assign each discovered Page / Instagram account to its brand.</p>
        ) : clients.filter((c) => (accountsByClient.get(c.id) ?? []).length > 0).map((c) => {
          const list = accountsByClient.get(c.id) ?? [];
          return (
            <details key={c.id} open={client?.id === c.id} className="mt-3 rounded-2xl border border-slate-200/80 bg-white">
              <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-3">
                <span className="font-bold text-slate-900">{c.name}</span>
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">✓ Active</span>
                <span className="ml-auto text-xs text-slate-500">{list.length} connected account{list.length === 1 ? "" : "s"} ▾</span>
              </summary>
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {list.map((account) => {
                  const decision = deleteDecision(account._count);
                  return (
                    <li key={account.id} className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <PlatformIcon platform={account.platform} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-slate-900">
                            {account.profileUrl ? <a href={account.profileUrl} target="_blank" rel="noreferrer" className="hover:underline">{account.username ? `@${account.username}` : account.name}</a> : (account.username ? `@${account.username}` : account.name)}
                          </p>
                          <p className="text-xs capitalize text-slate-500">{account.platform === "facebook" ? "Facebook Page" : "Instagram Account"} · Last synced: {formatDate(account.lastSyncedAt, timezone)} · Token expiry: {formatDate(account.tokenExpiresAt, timezone)}</p>
                        </div>
                        <HealthBadge status={account.status} tokenExpiresAt={account.tokenExpiresAt} />
                        {canManage ? (
                          <>
                            <a href={`/api/meta/connect?accountId=${account.id}`}><Button type="button" variant="secondary">↻ Reconnect</Button></a>
                            {account.platform === "facebook" && account.status !== "disconnected" ? (
                              <form action={enableCommentWebhooks}><input type="hidden" name="accountId" value={account.id} /><Button type="submit" variant="secondary">💬 Webhooks</Button></form>
                            ) : null}
                            <details className="relative">
                              <summary className="cursor-pointer list-none rounded-full border border-slate-200 px-3 py-2 text-sm font-bold text-slate-600" aria-label={`More actions for ${account.name}`}>···</summary>
                              <div className="mt-2 space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                                <form action={moveSocialAccount} className="flex flex-wrap items-center gap-2">
                                  <input type="hidden" name="accountId" value={account.id} />
                                  <span className="text-sm text-slate-500">Move to:</span>
                                  <select name="targetClientId" defaultValue={account.clientId} aria-label={`Move ${account.name} to a client`} className={selectClass}>
                                    {clients.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                                  </select>
                                  <Button type="submit" variant="secondary">Move</Button>
                                </form>
                                {account.status !== "disconnected" ? (
                                  <form action={disconnectSocialAccount}><input type="hidden" name="accountId" value={account.id} /><Button type="submit" variant="secondary">Disconnect</Button></form>
                                ) : null}
                                <details>
                                  <summary className="cursor-pointer text-xs font-semibold text-red-700">Delete permanently from SocialsHub…</summary>
                                  <div className="mt-2 rounded-xl border border-red-200 bg-red-50 p-3">
                                    {decision.allowed ? (
                                      <form action={deleteSocialAccount} className="space-y-2">
                                        <input type="hidden" name="accountId" value={account.id} />
                                        <p className="text-xs text-red-800">Permanently removes connection/token from SocialsHub. Does <strong>not</strong> delete the Page/account on Meta. Type <strong>{account.name}</strong> to confirm.</p>
                                        <input name="confirmName" required placeholder={account.name} aria-label={`Type ${account.name} to confirm delete`} className="w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-sm sm:max-w-xs" />
                                        <div><Button type="submit" className="bg-red-600 hover:bg-red-700">Delete permanently</Button></div>
                                      </form>
                                    ) : <p className="text-xs text-red-800">{decision.reason} Nothing here ever deletes the Page/account on Meta itself.</p>}
                                  </div>
                                </details>
                              </div>
                            </details>
                          </>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </details>
          );
        })}
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card id="ad-accounts" className="lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">📊 Ad Accounts</h2>
              <p className="mt-0.5 text-sm text-slate-500">Manage Meta ad accounts, assign them to clients and control campaign access. Campaigns always created PAUSED.</p>
            </div>
            {canManage && client ? (
              <form action={syncAdAccountsAction}>
                <input type="hidden" name="clientId" value={client.id} />
                <input type="hidden" name="returnTo" value="/dashboard/accounts" />
                <Button type="submit">Sync Ad Accounts</Button>
              </form>
            ) : null}
          </div>
          {adAccounts.length === 0 ? (
            <p className="mt-3 text-sm text-slate-600">No ad accounts discovered yet. Click <strong>Connect Meta Account</strong> and grant ads permissions — discovery runs during connect.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead><tr className="text-[11px] uppercase tracking-wide text-slate-400"><th className="py-2 pr-3">Ad Account</th><th className="py-2 pr-3">Client</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {adAccounts.map((ad) => (
                    <tr key={ad.id}>
                      <td className="py-3 pr-3"><span className="font-semibold text-blue-700">∞ act_{ad.providerAccountId}</span><br /><span className="text-xs text-slate-500">{ad.name} · {ad.currency}{ad.timezoneName ? ` · ${ad.timezoneName}` : ""}{ad.accountStatus !== null && ad.accountStatus !== 1 ? ` · Meta status ${ad.accountStatus} (not active)` : ""}</span></td>
                      <td className="py-3 pr-3 text-slate-700">{ad.client?.name ?? ad.name}</td>
                      <td className="py-3 pr-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${ad.shared ? "bg-emerald-100 text-emerald-800" : ad.client ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-600"}`}>{ad.shared ? "Shared with all brands" : ad.client ? "Assigned" : "Unassigned"}</span></td>
                      <td className="py-3">
                        {canManage && client ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <form action={assignAdAccountAction} className="flex items-center gap-2">
                              <input type="hidden" name="clientId" value={client.id} /><input type="hidden" name="adAccountId" value={ad.id} /><input type="hidden" name="returnTo" value="/dashboard/accounts" />
                              <select name="targetClientId" defaultValue={ad.clientId ?? ""} aria-label={`Assign ${ad.name} to a client`} className={selectClass}>
                                <option value="">Unassigned</option>
                                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                              </select>
                              <Button type="submit" variant="secondary">Assign</Button>
                            </form>
                            <form action={toggleSharedAdAccountAction}>
                              <input type="hidden" name="clientId" value={client.id} /><input type="hidden" name="adAccountId" value={ad.id} /><input type="hidden" name="returnTo" value="/dashboard/accounts" />
                              <Button type="submit" variant="secondary">{ad.shared ? "Stop sharing" : "Share with all brands"}</Button>
                            </form>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <h2 className="text-base font-extrabold text-slate-900">📖 Account Setup Guide</h2>
          <p className="mt-0.5 text-sm text-slate-500">Get the most out of your connected accounts.</p>
          <ol className="mt-3 space-y-2 text-sm text-slate-700">
            {["Connect your Meta account (Facebook & Instagram)", "Enable webhooks for real-time comments + messages", "Assign ad accounts to the right client", "Sync regularly to keep data up to date"].map((step, i) => (
              <li key={step} className="flex items-center gap-3 rounded-xl bg-slate-50 px-3 py-2.5"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-700">{i + 1}</span>{step}</li>
            ))}
          </ol>
        </Card>
      </div>

      <Card id="integrations">
        <h2 className="text-base font-extrabold text-slate-900">🧩 More Platforms — Coming Soon</h2>
        <p className="mt-0.5 text-sm text-slate-500">We&apos;re working on support for more platforms. Each platform requires its own developer app approval and integration.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {PROVIDER_STUBS.map((stub) => (
            <div key={stub.id} className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-sm font-bold text-slate-900">{stub.name} <span className="ml-1 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-700">Coming soon</span></p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">{stub.tagline}</p>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">{stub.blocker}</p>
              <a href={stub.docsUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs font-semibold text-blue-600 underline">Developer docs ↗</a>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
