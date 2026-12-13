import { disconnectSocialAccount } from "@/lib/actions/social-account-actions";
import {
  assignAdAccountAction,
  syncAdAccountsAction,
} from "@/lib/actions/ads-actions";
import { isEncryptionConfigured } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { isMetaConfigured } from "@/lib/providers/meta";
import { PROVIDER_STUBS } from "@/lib/providers/stubs";
import { MANAGER_ROLES, getActiveContext } from "@/lib/tenant";
import { Button, Card } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

const ERROR_MESSAGES: Record<string, string> = {
  meta_not_configured:
    "Meta is not configured yet. Add META_APP_ID, META_APP_SECRET, META_REDIRECT_URI and TOKEN_ENCRYPTION_KEY to .env (see setup steps below), then restart the server.",
  meta_denied: "Meta connection was cancelled or denied. No accounts were connected.",
  invalid_state:
    "The connection link expired or was invalid. Please click Connect Meta and try again.",
  no_pages:
    "No Facebook Pages were found for that Meta account. Make sure you manage at least one Page and granted the requested permissions.",
  no_client: "Create or select a client first, then connect its accounts.",
  forbidden: "Only workspace owners, admins and managers can connect accounts.",
  plan_limit_accounts:
    "Plan limit reached for connected accounts. Upgrade the plan on the Billing page, then reconnect — no new accounts were added.",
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

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    connected: "bg-emerald-100 text-emerald-800",
    needs_reauthorization: "bg-amber-100 text-amber-800",
    disconnected: "bg-slate-200 text-slate-600",
  };
  const labels: Record<string, string> = {
    connected: "Connected",
    needs_reauthorization: "Needs reconnect",
    disconnected: "Disconnected",
  };
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${styles[status] ?? styles.disconnected}`}
    >
      {labels[status] ?? status}
    </span>
  );
}

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{
    success?: string;
    skipped?: string;
    error?: string;
    disconnected?: string;
    msg?: string;
  }>;
}) {
  const params = await searchParams;
  const { membership, workspace, client } = await getActiveContext();
  const configured = isMetaConfigured() && isEncryptionConfigured();
  const canManage = membership ? MANAGER_ROLES.includes(membership.role) : false;

  const accounts =
    workspace && client
      ? await prisma.socialAccount.findMany({
          where: { workspaceId: workspace.id, clientId: client.id },
          orderBy: [{ platform: "asc" }, { name: "asc" }],
          select: {
            id: true,
            platform: true,
            name: true,
            username: true,
            profileUrl: true,
            status: true,
            tokenExpiresAt: true,
            lastSyncedAt: true,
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

  const timezone = client?.timezone ?? workspace?.timezone ?? "Asia/Dhaka";

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Accounts</h1>
          <p className="mt-1 text-sm text-slate-600">
            {client
              ? `Facebook Pages and Instagram accounts for ${client.name} — অ্যাকাউন্ট সংযুক্ত করুন।`
              : "Select a client to connect its Facebook and Instagram accounts."}
          </p>
        </div>
        {canManage && client ? (
          <a href="/api/meta/connect">
            <Button type="button">Connect Meta</Button>
          </a>
        ) : null}
      </div>

      {params.success ? (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          Connected {params.success} account{params.success === "1" ? "" : "s"} from Meta. 🎉
        </p>
      ) : null}
      {params.skipped ? (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">
          {params.skipped} new account{params.skipped === "1" ? " was" : "s were"} not
          added — your plan&apos;s connected-accounts limit is full. Upgrade on the
          Billing page, then reconnect to add the rest.
        </p>
      ) : null}
      {params.disconnected ? (
        <p className="rounded-lg bg-slate-100 px-4 py-3 text-sm text-slate-700" role="status">
          Account disconnected and its token removed.
        </p>
      ) : null}
      {params.msg ? (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          {params.msg}
        </p>
      ) : null}
      {params.error && !ERROR_MESSAGES[params.error] ? (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {params.error}
        </p>
      ) : null}
      {params.error && ERROR_MESSAGES[params.error] ? (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {ERROR_MESSAGES[params.error]}
        </p>
      ) : null}

      {!configured ? (
        <Card>
          <h2 className="text-base font-semibold text-slate-900">
            Meta setup required (one-time)
          </h2>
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
              In Facebook Login settings, add this Valid OAuth Redirect URI:{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                http://localhost:3000/api/meta/callback
              </code>{" "}
              (use your real domain in production).
            </li>
            <li>
              Copy the App ID and App Secret into <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">.env</code> as{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">META_APP_ID</code>,{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">META_APP_SECRET</code>,{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">META_REDIRECT_URI</code>.
            </li>
            <li>
              Generate a token encryption key:{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">openssl rand -base64 32</code>{" "}
              and set it as <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">TOKEN_ENCRYPTION_KEY</code>.
            </li>
            <li>Restart the server, then click Connect Meta.</li>
          </ol>
        </Card>
      ) : null}

      <Card>
        <h2 className="text-base font-semibold text-slate-900">
          Connected accounts{client ? ` — ${client.name}` : ""}
        </h2>
        {accounts.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">
            No accounts connected yet for this client. Click{" "}
            <strong>Connect Meta</strong> to link its Facebook Page and Instagram
            Business account.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100">
            {accounts.map((account) => (
              <li key={account.id} className="flex flex-wrap items-center gap-3 py-3">
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white ${
                    account.platform === "facebook" ? "bg-blue-600" : "bg-pink-600"
                  }`}
                  aria-hidden
                >
                  {account.platform === "facebook" ? "f" : "◎"}
                </span>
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
                    <span className="font-normal capitalize text-slate-500">
                      · {account.platform}
                      {account.username ? ` · @${account.username}` : ""}
                    </span>
                  </p>
                  <p className="text-xs text-slate-500">
                    Token expiry: {formatDate(account.tokenExpiresAt, timezone)} ·
                    Last synced: {formatDate(account.lastSyncedAt, timezone)}
                  </p>
                </div>
                <StatusBadge status={account.status} />
                {canManage && account.status !== "disconnected" ? (
                  <form action={disconnectSocialAccount}>
                    <input type="hidden" name="accountId" value={account.id} />
                    <Button type="submit" variant="secondary">
                      Disconnect
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Ad accounts (M8)</h2>
            <p className="mt-1 text-sm text-slate-600">
              Discovered during Connect Meta (needs{" "}
              <code>ads_read</code>/<code>ads_management</code> — reconnect once
              if you connected before M8; public SaaS use needs Meta App
              Review). Assign each ad account to a client before boosting.
              Campaigns are always created PAUSED.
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
              <li key={adAccount.id} className="flex flex-wrap items-center gap-3 py-3">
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
                  </p>
                </div>
                {canManage && client && workspace ? (
                  <form action={assignAdAccountAction} className="flex items-center gap-2">
                    <input type="hidden" name="clientId" value={client.id} />
                    <input type="hidden" name="adAccountId" value={adAccount.id} />
                    <input type="hidden" name="returnTo" value="/dashboard/accounts" />
                    <select
                      name="targetClientId"
                      defaultValue={adAccount.clientId ?? ""}
                      aria-label={`Assign ${adAccount.name} to a client`}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="">Unassigned</option>
                      {workspace.clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <Button type="submit" variant="secondary">Assign</Button>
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
