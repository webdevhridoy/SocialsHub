import "server-only";
import { TokenBucket } from "@/lib/plans";

/**
 * In-memory rate limiting (M10 hardening).
 *
 * Buckets live in this process only. That is correct for a single
 * app instance; when scaling to multiple instances, move the buckets
 * to Redis (the worker already requires it) so limits are shared.
 * Keys are namespaced by caller, e.g. `ai:<userId>`, `invite:<ip>`.
 */

const buckets = new Map<string, TokenBucket>();
const MAX_KEYS = 10_000; // crude memory bound; oldest keys are dropped

export interface RateLimitResult {
  ok: boolean;
  retryAfterSeconds: number;
}

export function rateLimit(
  key: string,
  capacity: number,
  refillPerSecond: number,
): RateLimitResult {
  let bucket = buckets.get(key);
  if (!bucket) {
    if (buckets.size >= MAX_KEYS) {
      const oldest = buckets.keys().next().value;
      if (oldest) buckets.delete(oldest);
    }
    bucket = new TokenBucket(capacity, refillPerSecond);
    buckets.set(key, bucket);
  }
  if (bucket.tryConsume(1)) return { ok: true, retryAfterSeconds: 0 };
  return {
    ok: false,
    retryAfterSeconds: Math.max(1, Math.ceil(bucket.retryAfterMs(1) / 1000)),
  };
}

/** AI generation actions: burst 10, then ~10/minute sustained per user. */
export function rateLimitAi(userId: string): RateLimitResult {
  return rateLimit(`ai:${userId}`, 10, 10 / 60);
}

/** Invite acceptance attempts: burst 10, then ~10/minute per key. */
export function rateLimitInviteAccept(key: string): RateLimitResult {
  return rateLimit(`invite-accept:${key}`, 10, 10 / 60);
}
