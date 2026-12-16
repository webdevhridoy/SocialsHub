import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Pure comment logic (M6): lead detection, Graph payload normalization,
 * Meta webhook signature verification + parsing. No DB, no network —
 * covered by scripts/test-comments.ts. Server code in meta-comments.ts
 * and the webhook route add tenant ids and persist the results.
 */

export type CommentProvider = "facebook" | "instagram";

/** A comment normalized from any Meta shape, minus tenant/account ids. */
export interface NormalizedComment {
  provider: CommentProvider;
  providerCommentId: string;
  providerPostId: string;
  parentProviderId: string | null;
  authorName: string;
  authorId: string | null;
  text: string;
  permalink: string | null;
  providerCreatedAt: Date;
  isLead: boolean;
  leadReason: string | null;
}

/* ------------------------------------------------------------------ */
/* Lead detection                                                      */
/* ------------------------------------------------------------------ */

// Bangla keywords match as substrings (no word boundaries in Bangla
// script usage here); Latin/Banglish keywords match whole words so e.g.
// "priceless" or "orderly" do not flag.
const BANGLA_LEAD_KEYWORDS: { keyword: string; reason: string }[] = [
  { keyword: "দাম", reason: "price question (দাম)" },
  { keyword: "কত", reason: "price question (কত)" },
  { keyword: "ডেমো", reason: "demo request (ডেমো)" },
  { keyword: "অর্ডার", reason: "order intent (অর্ডার)" },
  { keyword: "কিনতে", reason: "buying intent (কিনতে)" },
  { keyword: "ইনবক্স", reason: "inbox request (ইনবক্স)" },
];

const LATIN_LEAD_KEYWORDS: { keyword: string; reason: string }[] = [
  { keyword: "price", reason: "price question (price)" },
  { keyword: "koto", reason: "price question (koto)" },
  { keyword: "dam", reason: "price question (dam)" },
  { keyword: "demo", reason: "demo request (demo)" },
  { keyword: "order", reason: "order intent (order)" },
  { keyword: "inbox", reason: "inbox request (inbox)" },
  { keyword: "whatsapp", reason: "WhatsApp request" },
  { keyword: "available", reason: "availability question (available)" },
  { keyword: "kinte", reason: "buying intent (kinte)" },
  { keyword: "buy", reason: "buying intent (buy)" },
];

export function detectLead(text: string): { isLead: boolean; reason: string | null } {
  const lower = text.toLowerCase();
  for (const { keyword, reason } of BANGLA_LEAD_KEYWORDS) {
    if (lower.includes(keyword)) return { isLead: true, reason };
  }
  for (const { keyword, reason } of LATIN_LEAD_KEYWORDS) {
    if (new RegExp(`\\b${keyword}\\b`).test(lower)) {
      return { isLead: true, reason };
    }
  }
  return { isLead: false, reason: null };
}

/* ------------------------------------------------------------------ */
/* Graph payload normalization                                         */
/* ------------------------------------------------------------------ */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number") return String(value);
  return null;
}

function parseDate(value: unknown, fallback: Date): Date {
  if (typeof value === "number") {
    // Meta webhook created_time is epoch seconds.
    const date = new Date(value * 1000);
    return Number.isNaN(date.getTime()) ? fallback : date;
  }
  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? fallback : date;
  }
  return fallback;
}

function withLead(base: Omit<NormalizedComment, "isLead" | "leadReason">): NormalizedComment {
  const lead = detectLead(base.text);
  return { ...base, isLead: lead.isLead, leadReason: lead.reason };
}

/**
 * Facebook Graph comment shape:
 * { id, message, from: { id, name }, created_time, permalink_url,
 *   parent: { id } } — fetched under /{post-id}/comments, so the post id
 * is passed in (webhooks carry it as post_id instead).
 */
export function normalizeFacebookComment(
  raw: unknown,
  providerPostId: string,
  fallbackDate: Date = new Date(),
): NormalizedComment | null {
  const comment = asRecord(raw);
  if (!comment) return null;
  const id = asString(comment.id) ?? asString(comment.comment_id);
  if (!id) return null;
  const from = asRecord(comment.from);
  const parent = asRecord(comment.parent);
  return withLead({
    provider: "facebook",
    providerCommentId: id,
    providerPostId: asString(comment.post_id) ?? providerPostId,
    parentProviderId:
      asString(parent?.id) ??
      (asString(comment.parent_id) && asString(comment.parent_id) !== asString(comment.post_id)
        ? asString(comment.parent_id)
        : null),
    authorName:
      asString(from?.name) ?? asString(comment.sender_name) ?? "Facebook user",
    authorId: asString(from?.id) ?? asString(comment.sender_id),
    text: asString(comment.message) ?? "",
    permalink: asString(comment.permalink_url),
    providerCreatedAt: parseDate(comment.created_time, fallbackDate),
  });
}

/**
 * Instagram Graph comment shape:
 * { id, text, username, from: { id, username }, timestamp,
 *   parent_id?, media: { id } } — fetched under /{media-id}/comments.
 */
export function normalizeInstagramComment(
  raw: unknown,
  providerPostId: string,
  fallbackDate: Date = new Date(),
): NormalizedComment | null {
  const comment = asRecord(raw);
  if (!comment) return null;
  const id = asString(comment.id);
  if (!id) return null;
  const from = asRecord(comment.from);
  const media = asRecord(comment.media);
  const username = asString(comment.username) ?? asString(from?.username);
  return withLead({
    provider: "instagram",
    providerCommentId: id,
    providerPostId: asString(media?.id) ?? providerPostId,
    parentProviderId: asString(comment.parent_id),
    authorName: username ? `@${username.replace(/^@/, "")}` : "Instagram user",
    authorId: asString(from?.id),
    text: asString(comment.text) ?? "",
    permalink: null, // IG comments have no public permalink in Graph API
    providerCreatedAt: parseDate(comment.timestamp, fallbackDate),
  });
}

/* ------------------------------------------------------------------ */
/* Webhooks                                                            */
/* ------------------------------------------------------------------ */

/**
 * Verify Meta's X-Hub-Signature-256 header: "sha256=<hex HMAC-SHA256 of
 * the raw body, keyed with the app secret>". Timing-safe comparison.
 */
export function verifyWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  appSecret: string | null | undefined,
): boolean {
  if (!signatureHeader || !appSecret) return false;
  const [algorithm, provided] = signatureHeader.split("=", 2);
  if (algorithm !== "sha256" || !provided) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const providedBuffer = Buffer.from(provided.trim().toLowerCase(), "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (providedBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(providedBuffer, expectedBuffer);
}

export interface WebhookCommentEvent {
  provider: CommentProvider;
  /** Page id (facebook) or IG business account id (instagram). */
  accountExternalId: string;
  eventType: string; // "page/feed" | "instagram/comments"
  comment: NormalizedComment;
}

/**
 * Extract comment events from a Meta webhook payload. Non-comment
 * changes (reactions, posts, edits of other items) are ignored; comment
 * removals/hides are also ignored in M6 (sync reconciles status).
 */
export function parseWebhookPayload(payload: unknown): WebhookCommentEvent[] {
  const root = asRecord(payload);
  if (!root) return [];
  const object = asString(root.object);
  const entries = Array.isArray(root.entry) ? root.entry : [];
  const events: WebhookCommentEvent[] = [];

  for (const rawEntry of entries) {
    const entry = asRecord(rawEntry);
    if (!entry) continue;
    const accountExternalId = asString(entry.id);
    if (!accountExternalId) continue;
    const fallbackDate = parseDate(entry.time, new Date());
    const changes = Array.isArray(entry.changes) ? entry.changes : [];

    for (const rawChange of changes) {
      const change = asRecord(rawChange);
      if (!change) continue;
      const field = asString(change.field);
      const value = asRecord(change.value);
      if (!value) continue;

      if (object === "page" && field === "feed") {
        // Only new/edited comments; skip posts, reactions, removals.
        if (value.item !== "comment") continue;
        if (value.verb !== "add" && value.verb !== "edited") continue;
        // Comments made by the Page itself are our own replies — the
        // reply action already records them; skip to avoid duplicates
        // with a misleading author.
        if (asString(value.sender_id) === accountExternalId) continue;
        const comment = normalizeFacebookComment(
          value,
          asString(value.post_id) ?? "",
          fallbackDate,
        );
        if (comment && comment.providerPostId) {
          events.push({
            provider: "facebook",
            accountExternalId,
            eventType: "page/feed",
            comment,
          });
        }
      } else if (object === "instagram" && field === "comments") {
        const comment = normalizeInstagramComment(value, "", fallbackDate);
        if (comment && comment.providerPostId) {
          events.push({
            provider: "instagram",
            accountExternalId,
            eventType: "instagram/comments",
            comment,
          });
        }
      }
    }
  }
  return events;
}

/** Event type label for storing a raw webhook delivery. */
export function webhookEventType(payload: unknown): string {
  const root = asRecord(payload);
  const object = asString(root?.object) ?? "unknown";
  const entries = Array.isArray(root?.entry) ? root.entry : [];
  for (const rawEntry of entries) {
    const entry = asRecord(rawEntry);
    if (Array.isArray(entry?.messaging) && entry.messaging.length > 0) {
      const first = asRecord(entry.messaging[0]);
      return first?.postback ? `${object}/messaging_postbacks` : `${object}/messages`;
    }
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const rawChange of changes) {
      const field = asString(asRecord(rawChange)?.field);
      if (field) return `${object}/${field}`;
    }
  }
  return object;
}
