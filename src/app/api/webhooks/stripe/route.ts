import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { isPlanId } from "@/lib/plans";
import { verifyStripeSignature } from "@/lib/stripe-signature";

export const dynamic = "force-dynamic";

/**
 * Stripe webhook (M10 scaffold).
 *
 * Signature-verified with STRIPE_WEBHOOK_SECRET (HMAC, 5-min
 * tolerance). Without the secret every delivery is rejected — the
 * plan can then only change via owner manual activation.
 *
 * Handled events:
 * - checkout.session.completed → activate plan from metadata,
 *   store stripe customer/subscription ids.
 * - customer.subscription.deleted → back to free, status canceled.
 * - customer.subscription.updated → mirror status; downgrade to
 *   free when the subscription is canceled/unpaid.
 * Everything else is acknowledged and ignored. Idempotent: replaying
 * the same event sets the same state.
 */

interface StripeEvent {
  type?: string;
  data?: {
    object?: {
      id?: string;
      customer?: string;
      subscription?: string;
      status?: string;
      client_reference_id?: string;
      metadata?: { workspaceId?: string; plan?: string };
    };
  };
}

export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  const payload = await request.text();
  if (!secret) {
    return NextResponse.json(
      { error: "Stripe webhook secret not configured." },
      { status: 503 },
    );
  }
  const verification = verifyStripeSignature(
    payload,
    request.headers.get("stripe-signature"),
    secret,
  );
  if (!verification.ok) {
    return NextResponse.json({ error: verification.error }, { status: 400 });
  }

  let event: StripeEvent;
  try {
    event = JSON.parse(payload) as StripeEvent;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const object = event.data?.object ?? {};
  const workspaceId = object.metadata?.workspaceId ?? object.client_reference_id;

  try {
    if (event.type === "checkout.session.completed" && workspaceId) {
      const plan = object.metadata?.plan;
      if (isPlanId(plan) && plan !== "free") {
        await prisma.workspace.update({
          where: { id: workspaceId },
          data: {
            plan,
            planStatus: "active",
            stripeCustomerId: object.customer ?? undefined,
            stripeSubscriptionId: object.subscription ?? undefined,
          },
        });
        await prisma.jobLog.create({
          data: {
            type: "billing_stripe",
            refId: workspaceId,
            status: "activated",
            message: `Stripe checkout completed — ${plan} plan activated.`,
            metadata: { workspaceId, plan, source: "stripe_webhook" },
          },
        });
      }
    } else if (
      (event.type === "customer.subscription.deleted" ||
        event.type === "customer.subscription.updated") &&
      object.id
    ) {
      const workspace = await prisma.workspace.findFirst({
        where: { stripeSubscriptionId: object.id },
        select: { id: true },
      });
      if (workspace) {
        const canceled =
          event.type === "customer.subscription.deleted" ||
          object.status === "canceled" ||
          object.status === "unpaid";
        await prisma.workspace.update({
          where: { id: workspace.id },
          data: canceled
            ? { plan: "free", planStatus: "canceled" }
            : { planStatus: object.status ?? "active" },
        });
        await prisma.jobLog.create({
          data: {
            type: "billing_stripe",
            refId: workspace.id,
            status: canceled ? "canceled" : "status_updated",
            message: canceled
              ? "Stripe subscription ended — workspace returned to Free plan."
              : `Stripe subscription status: ${object.status ?? "unknown"}.`,
            metadata: { workspaceId: workspace.id, source: "stripe_webhook" },
          },
        });
      }
    }
  } catch (error) {
    // Unknown workspace etc.: log safely, still ack so Stripe stops
    // retrying a delivery we can never process.
    console.error(
      "Stripe webhook handling failed:",
      error instanceof Error ? error.message : "unknown",
    );
  }

  return NextResponse.json({ received: true });
}
