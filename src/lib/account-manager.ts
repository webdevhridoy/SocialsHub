/**
 * Pure account-manager logic (no DB, no server-only imports) so it can be
 * unit-tested directly: account health, the permanent-delete guard, and
 * validation of the post-discovery assignment picker.
 */

export type AccountHealth =
  | "connected"
  | "expiring_soon"
  | "expired"
  | "needs_reauthorization"
  | "disconnected";

const EXPIRING_SOON_MS = 7 * 24 * 60 * 60 * 1000;

/** Derive display health from stored status + token expiry. */
export function accountHealth(
  status: string,
  tokenExpiresAt: Date | null,
  now: Date = new Date(),
): AccountHealth {
  if (status === "disconnected") return "disconnected";
  if (status === "needs_reauthorization") return "needs_reauthorization";
  if (tokenExpiresAt) {
    const msLeft = tokenExpiresAt.getTime() - now.getTime();
    if (msLeft <= 0) return "expired";
    if (msLeft <= EXPIRING_SOON_MS) return "expiring_soon";
  }
  return "connected";
}

export interface AccountHistoryCounts {
  destinations: number;
  comments: number;
  accountInsights: number;
  postInsights: number;
}

export type DeleteDecision =
  | { allowed: true }
  | { allowed: false; reason: string; total: number };

/**
 * Permanent delete guard. PostDestination / Comment / insight rows
 * cascade-delete with the SocialAccount in the schema, so deleting an
 * account with history would silently wipe post, comment and analytics
 * history. Block instead and point at Disconnect (token removed,
 * history kept). Accounts with no history can be deleted outright.
 */
export function deleteDecision(counts: AccountHistoryCounts): DeleteDecision {
  const total =
    counts.destinations +
    counts.comments +
    counts.accountInsights +
    counts.postInsights;
  if (total === 0) return { allowed: true };
  const parts: string[] = [];
  if (counts.destinations > 0)
    parts.push(`${counts.destinations} post destination(s)`);
  if (counts.comments > 0) parts.push(`${counts.comments} comment(s)`);
  const insights = counts.accountInsights + counts.postInsights;
  if (insights > 0) parts.push(`${insights} insight record(s)`);
  return {
    allowed: false,
    total,
    reason:
      `This account has history (${parts.join(", ")}). ` +
      "Deleting it would erase that history, so permanent delete is blocked. " +
      "Use Disconnect instead — it removes the token and stops all activity " +
      "while keeping the history.",
  };
}

/** One discovered account staged for the assignment picker. */
export interface PendingAccount {
  platform: "facebook" | "instagram";
  externalId: string;
  name: string;
  username: string | null;
  profileUrl: string | null;
  /** AES-256-GCM encrypted, same as SocialAccount.accessTokenEncrypted. */
  accessTokenEncrypted: string;
  scopes: string[];
  tokenExpiresAt: string | null; // ISO string (JSON-safe)
  capabilities: Record<string, unknown>;
}

export const SKIP_ASSIGNMENT = "skip";

export type AssignmentResult =
  | { ok: true; assignments: { index: number; clientId: string }[]; skipped: number }
  | { ok: false; error: string };

/**
 * Validate picker submissions: one choice per pending account, either
 * SKIP_ASSIGNMENT ("Don't connect") or a client id that belongs to the
 * workspace. Anything else (missing, forged, cross-tenant) is rejected
 * wholesale — no partial saves.
 */
export function validateAssignments(
  choices: (string | null | undefined)[],
  pendingCount: number,
  validClientIds: ReadonlySet<string>,
): AssignmentResult {
  if (choices.length !== pendingCount) {
    return { ok: false, error: "Assignment form is incomplete. Please try again." };
  }
  const assignments: { index: number; clientId: string }[] = [];
  let skipped = 0;
  for (let index = 0; index < choices.length; index++) {
    const choice = choices[index];
    if (choice === SKIP_ASSIGNMENT) {
      skipped += 1;
      continue;
    }
    if (!choice || !validClientIds.has(choice)) {
      return {
        ok: false,
        error: "One of the selected clients is not in this workspace.",
      };
    }
    assignments.push({ index, clientId: choice });
  }
  return { ok: true, assignments, skipped };
}

/** Confirmation for permanent delete: user types the account name. */
export function deleteConfirmationMatches(
  typed: string,
  accountName: string,
): boolean {
  return typed.trim().toLowerCase() === accountName.trim().toLowerCase();
}

/**
 * Smart picker default: match a discovered account to the client whose
 * name appears in the account name/username (normalized to lowercase
 * alphanumerics, so "Krishi Bazar - কৃষিবাজার" and "@krishibazar.si"
 * both match client "Krishi Bazar", and "Raifa's Mart" matches itself).
 * Longest client name wins; returns null when nothing matches.
 */
export function suggestedClientId(
  accountName: string,
  username: string | null,
  clients: { id: string; name: string }[],
): string | null {
  const normalize = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const haystacks = [normalize(accountName), normalize(username ?? "")].filter(Boolean);
  let best: { id: string; length: number } | null = null;
  for (const client of clients) {
    const needle = normalize(client.name);
    if (needle.length < 3) continue;
    if (haystacks.some((h) => h.includes(needle))) {
      if (!best || needle.length > best.length) best = { id: client.id, length: needle.length };
    }
  }
  return best?.id ?? null;
}
