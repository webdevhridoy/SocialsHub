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
import { Button, Card, PageHeader, PlatformBadge } from "@/components/ui/primitives";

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

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Connected Accounts & Setup"
        subtitle="Every Facebook Page, Instagram and ad account in this workspace, grouped by client/brand. Disconnect or delete here only removes SocialsHub's connection — nothing is ever deleted on Meta."
        actions={
          canManage && client ? (
            <a href="/api/meta/connect">
              <Button type="button">+ Connect Meta</Button>
            </a>
          ) : null
        }
      />

      {params.msg ? (
        <p className="rounded-2xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 shadow-card" role="status">
          {params.msg}
        </p>
      ) : null}
      {params.error ? (
        <p className="rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700 shadow-card" role="alert">
          {ERROR_MESSAGES[params.error] ?? params.error}
        </p>
      ) : null}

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

      <Card>
        <h2 className="text-base font-semibold text-slate-900">
          Connected accounts by client
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Newly connected and reconnected Facebook Pages are subscribed to
          comment webhooks automatically. For a Page connected earlier,
          click <strong>Enable comment webhooks</strong> once — without it
          Meta never delivers that Page&apos;s comment events. Instagram
          comment webhooks are switched on at app level (Instagram{" "}
          <code>comments</code> field in the Meta app dashboard); there is
          no per-account button for Instagram.
        </p>
        {accounts.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">
            No accounts connected yet. Select a client, click{" "}
            <strong>Connect Meta</strong>, then assign each discovered Page /
            Instagram account to its brand.
          </p>
        ) : (
          clients
            .filter((c) => (accountsByClient.get(c.id) ?? []).length > 0)
            .map((c) => (
              <div key={c.id} className="mt-5">
                <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">
                  {c.name}
                  {client?.id === c.id ? " · active" : ""}
                </h3>
                <ul className="mt-3 space-y-3">
                  {(accountsByClient.get(c.id) ?? []).map((account) => {
                    const decision = deleteDecision(account._count);
                    return (
                      <li key={account.id} className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 transition hover:bg-white hover:shadow-card">
                        <div className="flex flex-wrap items-center gap-3">
                          <PlatformIcon platform={account.platform} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-slate-900">
                              {account.profileUrl ? (
                                <a
                                  href={account.profileUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="hover:underline"
                                >
                                  {account.name}
                                </a>
                              ) : (
                                account.name
                              )}{" "}
                              {account.username ? (
                                <span className="font-normal text-slate-500"> · @{account.username}</span>
                              ) : null}
                            </p>
                            <p className="text-xs text-slate-500">
                              Token expiry: {formatDate(account.tokenExpiresAt, timezone)} ·
                              Last synced: {formatDate(account.lastSyncedAt, timezone)}
                            </p>
                          </div>
                          <span className="flex shrink-0 flex-wrap items-center gap-1.5">
                            <PlatformBadge platform={account.platform} />
                            <HealthBadge
                              status={account.status}
                              tokenExpiresAt={account.tokenExpiresAt}
                            />
                          </span>
                        </div>

                        {canManage ? (
                          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                            <a href={`/api/meta/connect?accountId=${account.id}`}>
                              <Button type="button" variant="secondary" className="w-full sm:w-auto">
                                Reconnect
                              </Button>
                            </a>
                            {account.platform === "facebook" &&
                            account.status !== "disconnected" ? (
                              <form action={enableCommentWebhooks}>
                                <input type="hidden" name="accountId" value={account.id} />
                                <Button type="submit" variant="secondary" className="w-full sm:w-auto">
                                  Enable comment webhooks
                                </Button>
                              </form>
                            ) : null}
                            {account.status !== "disconnected" ? (
                              <form action={disconnectSocialAccount}>
                                <input type="hidden" name="accountId" value={account.id} />
                                <Button type="submit" variant="secondary" className="w-full sm:w-auto">
                                  Disconnect
                                </Button>
                              </form>
                            ) : null}
                            <form
                              action={moveSocialAccount}
                              className="flex flex-col gap-2 sm:flex-row sm:items-center"
                            >
                              <input type="hidden" name="accountId" value={account.id} />
                              <span className="text-sm text-slate-500">Move to:</span>
                              <select
                                name="targetClientId"
                                defaultValue={account.clientId}
                                aria-label={`Move ${account.name} to a client`}
                                className={selectClass}
                              >
                                {clients.map((target) => (
                                  <option key={target.id} value={target.id}>
                                    {target.name}
                                  </option>
                                ))}
                              </select>
                              <Button type="submit" variant="secondary" className="w-full sm:w-auto">
                                Move
                              </Button>
                            </form>
                          </div>
                        ) : null}

                        {canManage ? (
                          <details className="mt-2">
                            <summary className="cursor-pointer text-xs font-semibold text-red-700">
                              Delete permanently from SocialsHub…
                            </summary>
                            <div className="mt-2 rounded-xl border border-red-200 bg-red-50 p-3">
                              {decision.allowed ? (
                                <form action={deleteSocialAccount} className="space-y-2">
                                  <input type="hidden" name="accountId" value={account.id} />
                                  <p className="text-xs leading-relaxed text-red-800">
                                    This permanently removes the connection and token
                                    from SocialsHub. It does <strong>not</strong> delete
                                    the Page/account on Facebook/Instagram. Type{" "}
                                    <strong>{account.name}</strong> to confirm.
                                  </p>
                                  <input
                                    name="confirmName"
                                    required
                                    placeholder={account.name}
                                    aria-label={`Type ${account.name} to confirm delete`}
                                    className="w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-sm sm:max-w-xs"
                                  />
                                  <div>
                                    <Button
                                      type="submit"
                                      className="bg-red-600 hover:bg-red-700"
                                    >
                                      Delete permanently
                                    </Button>
                                  </div>
                                </form>
                              ) : (
                                <p className="text-xs leading-relaxed text-red-800">
                                  {decision.reason} Nothing here ever deletes the
                                  Page/account on Meta itself.
                                </p>
                              )}
                            </div>
                          </details>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
        )}
      </Card>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Ad accounts</h2>
            <p className="mt-1 text-sm text-slate-600">
              Discovered during Connect Meta / Reconnect. New ad accounts start{" "}
              <strong>unassigned</strong> — assign each to a client before
              boosting, or turn on <strong>Share with all brands</strong> so
              one ad account (one card) can boost every brand&apos;s posts.
              Campaigns are always created PAUSED; nothing spends without
              manual activation.
            </p>
          </div>
          {canManage && client ? (
            <form action={syncAdAccountsAction}>
              <input type="hidden" name="clientId" value={client.id} />
              <input type="hidden" name="returnTo" value="/dashboard/accounts" />
              <Button type="submit" variant="secondary">Sync ad accounts</Button>
            </form>
          ) : null}
        </div>
        {adAccounts.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">
            No ad accounts discovered yet. Click <strong>Connect Meta</strong>{" "}
            above and grant the ads permissions — discovery runs during connect.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100">
            {adAccounts.map((adAccount) => (
              <li key={adAccount.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:flex-wrap sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {adAccount.name}{" "}
                    <span className="font-normal text-slate-500">
                      · act_{adAccount.providerAccountId} · {adAccount.currency}
                      {adAccount.timezoneName ? ` · ${adAccount.timezoneName}` : ""}
                      {adAccount.accountStatus !== null && adAccount.accountStatus !== 1
                        ? ` · Meta status ${adAccount.accountStatus} (not active)`
                        : ""}
                    </span>
                  </p>
                  <p className="text-xs text-slate-500">
                    Assigned to: {adAccount.client?.name ?? "— unassigned —"}
                    {adAccount.shared ? (
                      <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">
                        Shared with all brands
                      </span>
                    ) : null}
                  </p>
                </div>
                {canManage && client ? (
                  <form action={assignAdAccountAction} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input type="hidden" name="clientId" value={client.id} />
                    <input type="hidden" name="adAccountId" value={adAccount.id} />
                    <input type="hidden" name="returnTo" value="/dashboard/accounts" />
                    <select
                      name="targetClientId"
                      defaultValue={adAccount.clientId ?? ""}
                      aria-label={`Assign ${adAccount.name} to a client`}
                      className={selectClass}
                    >
                      <option value="">Unassigned</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <Button type="submit" variant="secondary">Save</Button>
                  </form>
                ) : null}
                {canManage && client ? (
                  <form action={toggleSharedAdAccountAction}>
                    <input type="hidden" name="clientId" value={client.id} />
                    <input type="hidden" name="adAccountId" value={adAccount.id} />
                    <input type="hidden" name="returnTo" value="/dashboard/accounts" />
                    <Button type="submit" variant="secondary">
                      {adAccount.shared
                        ? "Stop sharing with all brands"
                        : "Share with all brands"}
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <h2 className="text-base font-semibold text-slate-900">More platforms — coming soon</h2>
        <p className="mt-1 text-sm text-slate-600">
          Each platform needs its own developer app approval. These are honest
          placeholders — there is no connect button until the real adapter ships.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {PROVIDER_STUBS.map((stub) => (
            <div key={stub.id} className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4">
              <p className="text-sm font-bold text-slate-900">
                {stub.name}{" "}
                <span className="ml-1 rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                  Coming soon
                </span>
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">{stub.tagline}</p>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">{stub.blocker}</p>
              <a
                href={stub.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-block text-xs font-medium text-brand-600 underline"
              >
                Developer docs
              </a>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
