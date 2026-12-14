import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Signed OAuth state (HMAC-SHA256 with AUTH_SECRET). Binds the Meta connect
 * flow to the signed-in user + active workspace/client and expires quickly,
 * so a callback can never attach accounts to another tenant.
 */

export interface OAuthStatePayload {
  userId: string;
  workspaceId: string;
  clientId: string;
  /** Set for per-account Reconnect: callback updates only this account. */
  reconnectAccountId?: string;
  nonce: string;
  /** Unix seconds. */
  exp: number;
}

const STATE_TTL_SECONDS = 10 * 60;

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new Error("AUTH_SECRET is not set.");
  return value;
}

function sign(data: string): string {
  return createHmac("sha256", secret()).update(data).digest("base64url");
}

export function createOAuthState(input: {
  userId: string;
  workspaceId: string;
  clientId: string;
  reconnectAccountId?: string;
}): string {
  const payload: OAuthStatePayload = {
    ...input,
    nonce: randomBytes(16).toString("base64url"),
    exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
  };
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${data}.${sign(data)}`;
}

export function verifyOAuthState(state: string | null): OAuthStatePayload | null {
  if (!state) return null;
  const [data, signature, ...rest] = state.split(".");
  if (!data || !signature || rest.length > 0) return null;

  const expected = sign(data);
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(data, "base64url").toString("utf8"),
    ) as OAuthStatePayload;
    if (
      typeof payload.userId !== "string" ||
      typeof payload.workspaceId !== "string" ||
      typeof payload.clientId !== "string" ||
      typeof payload.exp !== "number" ||
      payload.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
