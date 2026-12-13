/**
 * M10 launch tests: plan limits, invite tokens/validity, token-bucket
 * rate limiter, Stripe webhook signature. Pure logic, no DB/network.
 * Run: npx tsx scripts/test-launch.ts
 */
import assert from "node:assert";
import {
  PLAN_LIMITS,
  TokenBucket,
  checkLimit,
  generateInviteToken,
  hashInviteToken,
  inviteExpiry,
  inviteTokenMatches,
  inviteValidity,
  isInviteValid,
  isPlanId,
  usagePercent,
  type UsageCounts,
} from "../src/lib/plans";
import {
  signStripePayload,
  verifyStripeSignature,
} from "../src/lib/stripe-signature";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const zero: UsageCounts = { clients: 0, accounts: 0, seats: 0, aiPerMonth: 0 };

// --- Plan limits (exact numbers from the M10 spec) ---
check("plan limits match spec", () => {
  assert.deepEqual(PLAN_LIMITS.free, { clients: 1, accounts: 2, seats: 1, aiPerMonth: 20 });
  assert.deepEqual(PLAN_LIMITS.starter, { clients: 5, accounts: 10, seats: 3, aiPerMonth: 200 });
  assert.deepEqual(PLAN_LIMITS.agency, { clients: 50, accounts: 100, seats: 20, aiPerMonth: 2000 });
});

check("free plan: first client ok, second blocked", () => {
  assert.equal(checkLimit(zero, "free", "clients").ok, true);
  const atLimit = checkLimit({ ...zero, clients: 1 }, "free", "clients");
  assert.equal(atLimit.ok, false);
  assert.equal(atLimit.remaining, 0);
  assert.match(atLimit.message, /Plan limit reached/);
  assert.match(atLimit.message, /Free/);
});

check("adding multiple respects remaining slots", () => {
  const usage = { ...zero, accounts: 8 }; // starter limit 10
  assert.equal(checkLimit(usage, "starter", "accounts", 2).ok, true);
  const over = checkLimit(usage, "starter", "accounts", 3);
  assert.equal(over.ok, false);
  assert.equal(over.remaining, 2);
});

check("agency owner workspace is effectively unblocked for 5 brands", () => {
  const usage: UsageCounts = { clients: 5, accounts: 10, seats: 1, aiPerMonth: 100 };
  for (const kind of ["clients", "accounts", "seats", "aiPerMonth"] as const) {
    assert.equal(checkLimit(usage, "agency", kind).ok, true, kind);
  }
});

check("seats: free plan solo owner cannot invite", () => {
  assert.equal(checkLimit({ ...zero, seats: 1 }, "free", "seats").ok, false);
  assert.equal(checkLimit({ ...zero, seats: 1 }, "starter", "seats").ok, true);
});

check("aiPerMonth boundary", () => {
  assert.equal(checkLimit({ ...zero, aiPerMonth: 19 }, "free", "aiPerMonth").ok, true);
  assert.equal(checkLimit({ ...zero, aiPerMonth: 20 }, "free", "aiPerMonth").ok, false);
});

check("usagePercent clamps", () => {
  assert.equal(usagePercent(0, 10), 0);
  assert.equal(usagePercent(5, 10), 50);
  assert.equal(usagePercent(15, 10), 100);
  assert.equal(usagePercent(1, 0), 100);
});

check("isPlanId", () => {
  assert.equal(isPlanId("agency"), true);
  assert.equal(isPlanId("enterprise"), false);
  assert.equal(isPlanId(null), false);
});

// --- Invite tokens ---
check("invite token: hash stored, raw matches, wrong token fails", () => {
  const raw = generateInviteToken();
  assert.ok(raw.length >= 40);
  const hash = hashInviteToken(raw);
  assert.equal(hash.length, 64); // sha256 hex
  assert.notEqual(hash, raw);
  assert.equal(inviteTokenMatches(raw, hash), true);
  assert.equal(inviteTokenMatches(generateInviteToken(), hash), false);
  assert.equal(inviteTokenMatches(raw, "short"), false);
  assert.notEqual(generateInviteToken(), generateInviteToken());
});

check("invite validity: valid / expired / accepted", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  const future = new Date(now.getTime() + 60_000);
  const past = new Date(now.getTime() - 60_000);
  assert.equal(inviteValidity({ expiresAt: future, acceptedAt: null }, now), "valid");
  assert.equal(isInviteValid({ expiresAt: future, acceptedAt: null }, now), true);
  assert.equal(inviteValidity({ expiresAt: past, acceptedAt: null }, now), "expired");
  assert.equal(inviteValidity({ expiresAt: now, acceptedAt: null }, now), "expired");
  assert.equal(inviteValidity({ expiresAt: future, acceptedAt: past }, now), "accepted");
  // accepted wins over expired
  assert.equal(inviteValidity({ expiresAt: past, acceptedAt: past }, now), "accepted");
});

check("invite expiry is 7 days out", () => {
  const from = new Date("2026-12-13T00:00:00Z");
  assert.equal(inviteExpiry(from).toISOString(), "2026-12-20T00:00:00.000Z");
});

// --- Token bucket ---
check("token bucket: burst then block, refill over time", () => {
  const t0 = 1_000_000;
  const bucket = new TokenBucket(3, 1, t0); // 3 burst, 1/sec
  assert.equal(bucket.tryConsume(1, t0), true);
  assert.equal(bucket.tryConsume(1, t0), true);
  assert.equal(bucket.tryConsume(1, t0), true);
  assert.equal(bucket.tryConsume(1, t0), false);
  assert.equal(bucket.retryAfterMs(1, t0), 1000);
  assert.equal(bucket.tryConsume(1, t0 + 500), false); // half token
  assert.equal(bucket.tryConsume(1, t0 + 1000), true); // one full token
});

check("token bucket: capacity caps refill, cost > 1", () => {
  const t0 = 0;
  const bucket = new TokenBucket(5, 10, t0);
  assert.equal(bucket.available(t0 + 60_000), 5); // never above capacity
  assert.equal(bucket.tryConsume(5, t0 + 60_000), true);
  assert.equal(bucket.tryConsume(1, t0 + 60_000), false);
  assert.equal(bucket.retryAfterMs(2, t0 + 60_000), 200);
});

check("token bucket: AI limiter shape (10 burst, 10/min)", () => {
  const t0 = 5000;
  const bucket = new TokenBucket(10, 10 / 60, t0);
  for (let i = 0; i < 10; i++) assert.equal(bucket.tryConsume(1, t0), true);
  assert.equal(bucket.tryConsume(1, t0), false);
  // 6 seconds later one token has refilled
  assert.equal(bucket.tryConsume(1, t0 + 6000), true);
});

// --- Stripe signature ---
check("stripe signature: valid passes, tampered/wrong-secret/stale fail", () => {
  const secret = "whsec_test_secret";
  const payload = JSON.stringify({ type: "checkout.session.completed" });
  const now = 1_800_000_000;
  const header = signStripePayload(payload, secret, now);
  assert.equal(verifyStripeSignature(payload, header, secret, 300, now).ok, true);
  assert.equal(
    verifyStripeSignature(payload + " ", header, secret, 300, now).ok,
    false,
    "tampered payload",
  );
  assert.equal(
    verifyStripeSignature(payload, header, "whsec_other", 300, now).ok,
    false,
    "wrong secret",
  );
  assert.equal(
    verifyStripeSignature(payload, header, secret, 300, now + 301).ok,
    false,
    "stale timestamp",
  );
  assert.equal(verifyStripeSignature(payload, null, secret, 300, now).ok, false);
  assert.equal(verifyStripeSignature(payload, "garbage", secret, 300, now).ok, false);
  assert.equal(verifyStripeSignature(payload, header, "", 300, now).ok, false);
});

check("stripe signature: multiple v1 values, one matching", () => {
  const secret = "whsec_test_secret";
  const payload = "{}";
  const now = 1_800_000_000;
  const good = signStripePayload(payload, secret, now);
  const header = `${good},v1=${"0".repeat(64)}`;
  assert.equal(verifyStripeSignature(payload, header, secret, 300, now).ok, true);
});

console.log(`\nAll ${passed} launch checks passed.`);
