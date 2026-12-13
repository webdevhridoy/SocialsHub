import "server-only";
import type { PlanId } from "@/lib/plans";

/**
 * Stripe billing scaffold (M10). REST calls only, no SDK dependency.
 *
 * Nothing can charge anyone unless the operator sets STRIPE_SECRET_KEY
 * plus a price id per paid plan in the server environment. Without
 * them the Billing page shows "billing not configured" and the owner
 * can activate plans manually (own/agency deals).
 */

export function stripeSecretKey(): string | null {
  return process.env.STRIPE_SECRET_KEY?.trim() || null;
}

export function stripePriceId(plan: PlanId): string | null {
  if (plan === "starter") return process.env.STRIPE_PRICE_STARTER?.trim() || null;
  if (plan === "agency") return process.env.STRIPE_PRICE_AGENCY?.trim() || null;
  return null;
}

export function isStripeConfigured(): boolean {
  return Boolean(
    stripeSecretKey() && (stripePriceId("starter") || stripePriceId("agency")),
  );
}

export interface CheckoutResult {
  ok: boolean;
  url?: string;
  error?: string;
}

/**
 * Create a Stripe Checkout session (subscription mode) for a workspace.
 * The workspace id + plan ride in metadata and client_reference_id so
 * the webhook can activate exactly the right workspace.
 */
export async function createCheckoutSession(options: {
  workspaceId: string;
  workspaceName: string;
  plan: Exclude<PlanId, "free">;
  customerEmail: string;
  successUrl: string;
  cancelUrl: string;
}): Promise<CheckoutResult> {
  const secret = stripeSecretKey();
  const priceId = stripePriceId(options.plan);
  if (!secret || !priceId) {
    return { ok: false, error: "Billing is not configured on this server." };
  }

  const body = new URLSearchParams({
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    client_reference_id: options.workspaceId,
    customer_email: options.customerEmail,
    success_url: options.successUrl,
    cancel_url: options.cancelUrl,
    "metadata[workspaceId]": options.workspaceId,
    "metadata[plan]": options.plan,
    "subscription_data[metadata][workspaceId]": options.workspaceId,
    "subscription_data[metadata][plan]": options.plan,
  });

  try {
    const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await response.json().catch(() => null)) as {
      url?: string;
      error?: { message?: string };
    } | null;
    if (!response.ok || !data?.url) {
      return {
        ok: false,
        error: data?.error?.message ?? `Stripe checkout failed (${response.status}).`,
      };
    }
    return { ok: true, url: data.url };
  } catch {
    return { ok: false, error: "Could not reach Stripe. Try again shortly." };
  }
}
