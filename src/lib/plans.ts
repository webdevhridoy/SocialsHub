import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * SaaS plans, usage limits, invite tokens and a token-bucket rate
 * limiter (M10). Pure logic — no DB, no env — so it is unit-tested in
 * scripts/test-launch.ts. Server-side enforcement lives in
 * src/lib/usage.ts + the actions that call it; the UI only displays.
 */

export type PlanId = "free" | "starter" | "agency";
export type LimitKind = "clients" | "accounts" | "seats" | "aiPerMonth";

export interface PlanLimits {
  clients: number;
  accounts: number;
  seats: number;
  aiPerMonth: number;
}

export const PLAN_LIMITS: Record<PlanId, PlanLimits> = {
  free: { clients: 1, accounts: 2, seats: 1, aiPerMonth: 20 },
  starter: { clients: 5, accounts: 10, seats: 3, aiPerMonth: 200 },
  agency: { clients: 50, accounts: 100, seats: 20, aiPerMonth: 2000 },
};

export const PLAN_ORDER: PlanId[] = ["free", "starter", "agency"];

export const PLAN_LABELS: Record<PlanId, string> = {
  free: "Free",
  starter: "Starter",
  agency: "Agency",
};

/** Display prices for the pricing page. Billing charges only ever come
 * from Stripe price ids configured in env — these strings never charge. */
export const PLAN_PRICE_LABELS: Record<PlanId, string> = {
  free: "৳0",
  starter: "৳999/mo",
  agency: "৳2,999/mo",
};

export const LIMIT_LABELS: Record<LimitKind, string> = {
  clients: "clients/brands",
  accounts: "connected accounts",
  seats: "team seats",
  aiPerMonth: "AI generations this month",
};

export interface UsageCounts {
  clients: number;
  accounts: number;
  seats: number;
  aiPerMonth: number;
}

export interface LimitCheck {
  ok: boolean;
  plan: PlanId;
  kind: LimitKind;
  usage: number;
  limit: number;
  remaining: number;
  /** Human-readable, safe to show to the user. */
  message: string;
}

export function isPlanId(value: unknown): value is PlanId {
  return value === "free" || value === "starter" || value === "agency";
}

/**
 * Can the workspace add `adding` more of `kind` under its plan?
 * usage is the CURRENT count (before adding). At-limit is blocked:
 * usage == limit means no room for one more.
 */
export function checkLimit(
  usage: UsageCounts,
  plan: PlanId,
  kind: LimitKind,
  adding = 1,
): LimitCheck {
  const limit = PLAN_LIMITS[plan][kind];
  const current = Math.max(0, Math.floor(usage[kind] ?? 0));
  const want = Math.max(0, Math.floor(adding));
  const ok = current + want <= limit;
  const remaining = Math.max(0, limit - current);
  const message = ok
    ? `${current} of ${limit} ${LIMIT_LABELS[kind]} used on the ${PLAN_LABELS[plan]} plan.`
    : `Plan limit reached: the ${PLAN_LABELS[plan]} plan allows ${limit} ${LIMIT_LABELS[kind]} and this workspace already uses ${current}. Upgrade the plan on the Billing page to add more.`;
  return { ok, plan, kind, usage: current, limit, remaining, message };
}

/** Usage as a 0-100 percentage for meters (clamped). */
export function usagePercent(usage: number, limit: number): number {
  if (limit <= 0) return 100;
  return Math.min(100, Math.max(0, Math.round((usage / limit) * 100)));
}

// ---------- Invite tokens ----------

/** Raw invite token: 32 random bytes, base64url. Shown once in the link. */
export function generateInviteToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Only this hash is stored in the database. */
export function hashInviteToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

/** Constant-time check of a presented token against a stored hash. */
export function inviteTokenMatches(rawToken: string, storedHash: string): boolean {
  const presented = Buffer.from(hashInviteToken(rawToken), "utf8");
  const stored = Buffer.from(storedHash, "utf8");
  if (presented.length !== stored.length) return false;
  return timingSafeEqual(presented, stored);
}

export interface InviteState {
  expiresAt: Date;
  acceptedAt: Date | null;
}

export type InviteValidity = "valid" | "expired" | "accepted";

/** An invite is usable only before expiry and before acceptance. */
export function inviteValidity(invite: InviteState, now = new Date()): InviteValidity {
  if (invite.acceptedAt) return "accepted";
  if (invite.expiresAt.getTime() <= now.getTime()) return "expired";
  return "valid";
}

export function isInviteValid(invite: InviteState, now = new Date()): boolean {
  return inviteValidity(invite, now) === "valid";
}

export const INVITE_TTL_DAYS = 7;

export function inviteExpiry(from = new Date()): Date {
  return new Date(from.getTime() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
}

// ---------- Token-bucket rate limiter (pure) ----------

/**
 * Classic token bucket. `nowMs` is injectable for tests. The server
 * wrapper (src/lib/rate-limit.ts) keeps one bucket per key in memory;
 * for multi-instance deployments move buckets to Redis (noted there).
 */
export class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;

  constructor(
    readonly capacity: number,
    readonly refillPerSecond: number,
    nowMs = Date.now(),
  ) {
    this.tokens = capacity;
    this.lastRefillMs = nowMs;
  }

  private refill(nowMs: number): void {
    if (nowMs <= this.lastRefillMs) return;
    const elapsedSeconds = (nowMs - this.lastRefillMs) / 1000;
    this.tokens = Math.min(
      this.capacity,
      this.tokens + elapsedSeconds * this.refillPerSecond,
    );
    this.lastRefillMs = nowMs;
  }

  /** Consume `cost` tokens if available. Returns true when allowed. */
  tryConsume(cost = 1, nowMs = Date.now()): boolean {
    this.refill(nowMs);
    if (this.tokens >= cost) {
      this.tokens -= cost;
      return true;
    }
    return false;
  }

  /** Milliseconds until `cost` tokens will be available (0 if now). */
  retryAfterMs(cost = 1, nowMs = Date.now()): number {
    this.refill(nowMs);
    if (this.tokens >= cost) return 0;
    if (this.refillPerSecond <= 0) return Number.POSITIVE_INFINITY;
    return Math.ceil(((cost - this.tokens) / this.refillPerSecond) * 1000);
  }

  available(nowMs = Date.now()): number {
    this.refill(nowMs);
    return this.tokens;
  }
}
