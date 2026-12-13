"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { isPlanId, PLAN_LABELS } from "@/lib/plans";
import { createCheckoutSession, isStripeConfigured } from "@/lib/stripe";
import { requireUser, requireWorkspaceMember } from "@/lib/tenant";

/**
 * Billing actions (M10 scaffold).
 *
 * - startCheckoutAction: owner/admin. Creates a Stripe Checkout
 *   session ONLY when STRIPE_SECRET_KEY + the plan's price id are
 *   configured; otherwise it explains billing is not configured.
 *   The plan changes only via the signed Stripe webhook — never here.
 * - setPlanManuallyAction: OWNER only, for own/agency deals and
 *   manual activation while billing is unconfigured. Audit-logged.
 */

const BILLING_PATH = "/dashboard/billing";

function backTo(params: Record<string, string>): never {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  redirect(`${BILLING_PATH}?${search.toString()}`);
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

async function appOrigin(): Promise<string> {
  if (process.env.AUTH_URL) return process.env.AUTH_URL.replace(/\/$/, "");
  const headerStore = await headers();
  const host = headerStore.get("host") ?? "localhost:3000";
  const proto = headerStore.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}

export async function startCheckoutAction(formData: FormData) {
  const user = await requireUser();
  const workspaceId = String(formData.get("workspaceId") ?? "");
  const plan = String(formData.get("plan") ?? "");
  await requireWorkspaceMember(user.id, workspaceId, ["owner", "admin"]);

  if (!isPlanId(plan) || plan === "free") backTo({ error: "Choose a paid plan to upgrade." });
  if (!isStripeConfigured()) {
    backTo({
      error:
        "Billing is not configured on this server (STRIPE_SECRET_KEY / price ids missing). The workspace owner can activate a plan manually below.",
    });
  }

  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { name: true },
  });
  const origin = await appOrigin();
  const result = await createCheckoutSession({
    workspaceId,
    workspaceName: workspace?.name ?? "Workspace",
    plan,
    customerEmail: user.email ?? "",
    successUrl: `${origin}${BILLING_PATH}?msg=${encodeURIComponent("Payment received — your plan activates when Stripe confirms (webhook).")}`,
    cancelUrl: `${origin}${BILLING_PATH}?error=${encodeURIComponent("Checkout cancelled. No charge was made.")}`,
  });
  if (!result.ok || !result.url) backTo({ error: result.error ?? "Checkout failed." });
  await audit("billing_checkout", workspaceId, "started", `Stripe checkout started for ${PLAN_LABELS[plan]} plan.`, {
    workspaceId,
    plan,
    actorId: user.id,
  });
  redirect(result.url);
}

export async function setPlanManuallyAction(formData: FormData) {
  const user = await requireUser();
  const workspaceId = String(formData.get("workspaceId") ?? "");
  const plan = String(formData.get("plan") ?? "");
  // Owner only — manual activation is a commercial decision.
  await requireWorkspaceMember(user.id, workspaceId, ["owner"]);
  if (!isPlanId(plan)) backTo({ error: "Choose a valid plan." });

  const before = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { plan: true },
  });
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { plan, planStatus: plan === "free" ? null : "manual" },
  });
  await audit(
    "billing_plan",
    workspaceId,
    "manual_change",
    `Plan changed manually from ${before?.plan ?? "?"} to ${plan} by owner.`,
    { workspaceId, from: before?.plan ?? null, to: plan, actorId: user.id },
  );
  revalidatePath(BILLING_PATH);
  backTo({ msg: `Workspace plan is now ${PLAN_LABELS[plan]} (manual activation).` });
}
