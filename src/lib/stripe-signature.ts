import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Stripe webhook signature verification (pure, unit-tested).
 * Implements Stripe's scheme without the SDK: header
 * `t=<unix>,v1=<hex hmac>` where the signed payload is `${t}.${body}`
 * HMAC-SHA256 with the webhook signing secret. A timestamp tolerance
 * (default 5 minutes, Stripe's default) rejects replayed deliveries.
 */

export interface StripeSignatureResult {
  ok: boolean;
  error?: string;
}

export function verifyStripeSignature(
  payload: string,
  signatureHeader: string | null,
  secret: string,
  toleranceSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000),
): StripeSignatureResult {
  if (!secret) return { ok: false, error: "Webhook secret not configured." };
  if (!signatureHeader) return { ok: false, error: "Missing Stripe-Signature header." };

  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of signatureHeader.split(",")) {
    const [key, value] = part.split("=", 2).map((s) => s?.trim());
    if (key === "t" && value) timestamp = Number(value);
    if (key === "v1" && value) signatures.push(value);
  }
  if (!timestamp || !Number.isFinite(timestamp)) {
    return { ok: false, error: "Invalid signature timestamp." };
  }
  if (signatures.length === 0) return { ok: false, error: "No v1 signature." };
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return { ok: false, error: "Signature timestamp outside tolerance." };
  }

  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  const match = signatures.some((sig) => {
    const sigBuf = Buffer.from(sig, "utf8");
    return sigBuf.length === expectedBuf.length && timingSafeEqual(sigBuf, expectedBuf);
  });
  return match ? { ok: true } : { ok: false, error: "Signature mismatch." };
}

/** Test/helper: build a valid Stripe-Signature header for a payload. */
export function signStripePayload(
  payload: string,
  secret: string,
  timestampSeconds = Math.floor(Date.now() / 1000),
): string {
  const signature = createHmac("sha256", secret)
    .update(`${timestampSeconds}.${payload}`, "utf8")
    .digest("hex");
  return `t=${timestampSeconds},v1=${signature}`;
}
