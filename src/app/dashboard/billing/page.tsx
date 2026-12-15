import {
  LIMIT_LABELS,
  PLAN_LABELS,
  PLAN_LIMITS,
  PLAN_ORDER,
  PLAN_PRICE_LABELS,
  usagePercent,
  type LimitKind,
} from "@/lib/plans";
import { isStripeConfigured, stripePriceId } from "@/lib/stripe";
import { getActiveContext } from "@/lib/tenant";
import { getWorkspaceUsage } from "@/lib/usage";
import {
  setPlanManuallyAction,
  startCheckoutAction,
} from "@/lib/actions/billing-actions";
import { Button, Card, FieldError } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

const LIMIT_KINDS: LimitKind[] = ["clients", "accounts", "seats", "aiPerMonth"];

/**
 * Billing (M10 scaffold): current plan, usage meters, plan comparison.
 * Stripe checkout appears only when the operator configured keys;
 * otherwise the owner activates plans manually. Plan changes from
 * Stripe happen exclusively in the signed webhook.
 */
export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; msg?: string }>;
}) {
  const params = await searchParams;
  const { workspace, membership } = await getActiveContext();
  if (!workspace || !membership) {
    return <p className="text-sm text-slate-600">No workspace selected.</p>;
  }
  const usage = await getWorkspaceUsage(workspace.id);
  const limits = PLAN_LIMITS[workspace.plan];
  const stripeReady = isStripeConfigured();
  const isOwner = membership.role === "owner";
  const canCheckout = membership.role === "owner" || membership.role === "admin";

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Billing</h1>
        <p className="mt-1 text-sm text-slate-600">
          {workspace.name} is on the{" "}
          <strong>{PLAN_LABELS[workspace.plan]}</strong> plan
          {workspace.planStatus ? ` (${workspace.planStatus})` : ""}.
        </p>
      </div>

      <FieldError message={params.error} />
      {params.msg ? (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          {params.msg}
        </p>
      ) : null}
      {!stripeReady ? (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">
          Billing is not configured on this server yet (no Stripe keys) — no card
          can be charged. The workspace owner can activate a plan manually below
          for own/agency deals.
        </p>
      ) : null}

      <Card>
        <h2 className="text-base font-semibold text-slate-900">Usage this period</h2>
        <div className="mt-4 space-y-4">
          {LIMIT_KINDS.map((kind) => {
            const pct = usagePercent(usage[kind], limits[kind]);
            return (
              <div key={kind}>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="font-medium capitalize text-slate-700">
                    {LIMIT_LABELS[kind]}
                  </span>
                  <span className={pct >= 100 ? "font-bold text-red-600" : "text-slate-600"}>
                    {usage[kind]} / {limits[kind]}
                  </span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full ${pct >= 100 ? "bg-red-500" : pct >= 80 ? "bg-amber-500" : "bg-brand-600"}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Seats count members + pending invites. AI generations count real model
          calls this calendar month (template fallback is free).
        </p>
      </Card>

      <div className="grid gap-4 sm:grid-cols-3">
        {PLAN_ORDER.map((plan) => {
          const current = plan === workspace.plan;
          const planLimits = PLAN_LIMITS[plan];
          return (
            <Card key={plan} className={current ? "border-brand-500 ring-1 ring-brand-500" : ""}>
              <h2 className="text-base font-bold text-slate-900">
                {PLAN_LABELS[plan]}{" "}
                {current ? (
                  <span className="ml-1 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-semibold text-brand-800">
                    Current
                  </span>
                ) : null}
              </h2>
              <p className="mt-1 text-2xl font-extrabold text-slate-900">
                {PLAN_PRICE_LABELS[plan]}
              </p>
              <ul className="mt-3 space-y-1 text-sm text-slate-600">
                <li>{planLimits.clients} clients/brands</li>
                <li>{planLimits.accounts} connected accounts</li>
                <li>{planLimits.seats} team seats</li>
                <li>{planLimits.aiPerMonth} AI generations/mo</li>
              </ul>
              {!current && plan !== "free" && stripeReady && stripePriceId(plan) && canCheckout ? (
                <form action={startCheckoutAction} className="mt-4">
                  <input type="hidden" name="workspaceId" value={workspace.id} />
                  <input type="hidden" name="plan" value={plan} />
                  <Button type="submit" className="w-full">
                    Upgrade with Stripe
                  </Button>
                </form>
              ) : null}
              {!current && isOwner ? (
                <form action={setPlanManuallyAction} className="mt-2">
                  <input type="hidden" name="workspaceId" value={workspace.id} />
                  <input type="hidden" name="plan" value={plan} />
                  <Button type="submit" variant="secondary" className="w-full">
                    Activate manually (owner)
                  </Button>
                </form>
              ) : null}
            </Card>
          );
        })}
      </div>
      <p className="text-xs text-slate-500">
        Manual activation is for the owner&apos;s own brands and offline agency
        deals; it is audit-logged. With Stripe configured, paid upgrades go
        through Checkout and activate via the signed webhook only.
      </p>
    </div>
  );
}
