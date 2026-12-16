/**
 * Pure Messages inbox logic: Meta messaging webhook parsing, Graph
 * conversation normalization, 24-hour window guard, Send API payload.
 * No DB/network — unit-tested in messages.test.ts. Server code in
 * meta-messages.ts adds tenant ids and persists.
 */

export type MessagePlatform = "messenger" | "instagram";
export type MessageDirection = "inbound" | "outbound";

export interface NormalizedMessage {
  platform: MessagePlatform;
  providerMessageId: string;
  participantId: string;
  participantName: string;
  direction: MessageDirection;
  senderId: string;
  senderName: string | null;
  text: string;
  attachments: unknown[] | null;
  isEcho: boolean;
  providerCreatedAt: Date;
}

export interface WebhookMessageEvent {
  platform: MessagePlatform;
  /** Page id (messenger) or IG business account id (instagram). */
  accountExternalId: string;
  eventType: string; // "page/messages" | "instagram/messages"
  message: NormalizedMessage;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}
function asString(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v;
  if (typeof v === "number") return String(v);
  return null;
}
function parseDate(v: unknown, fallback = new Date()): Date {
  if (typeof v === "number") {
    // Webhook timestamps are epoch ms; entry.time is epoch seconds.
    const d = new Date(v > 1e12 ? v : v * 1000);
    return Number.isNaN(d.getTime()) ? fallback : d;
  }
  if (typeof v === "string") {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? fallback : d;
  }
  return fallback;
}

function attachmentText(attachments: unknown[] | null): string {
  if (!attachments?.length) return "";
  const types = attachments
    .map((a) => asString(asRecord(a)?.type))
    .filter(Boolean);
  return types.length ? `[${types.join(", ")} attachment]` : "[attachment]";
}

/**
 * Parse entry.messaging[] from a Meta webhook payload.
 * - object=page -> Messenger; object=instagram -> Instagram DM.
 * - message.is_echo = sent by the Page/IG account itself (e.g. from
 *   Business Suite or our own Send API call) -> outbound, participant
 *   is the recipient. Never counts as unread.
 * - postback events (Get Started / button taps) become inbound
 *   messages with the payload/title as text.
 * - delivery/read receipts and other event kinds are ignored.
 */
export function parseMessagingWebhookPayload(
  payload: unknown,
): WebhookMessageEvent[] {
  const root = asRecord(payload);
  if (!root) return [];
  const object = asString(root.object);
  const platform: MessagePlatform | null =
    object === "page" ? "messenger" : object === "instagram" ? "instagram" : null;
  if (!platform) return [];
  const events: WebhookMessageEvent[] = [];

  for (const rawEntry of Array.isArray(root.entry) ? root.entry : []) {
    const entry = asRecord(rawEntry);
    if (!entry) continue;
    const accountExternalId = asString(entry.id);
    if (!accountExternalId) continue;
    const fallbackDate = parseDate(entry.time);

    for (const rawEvent of Array.isArray(entry.messaging) ? entry.messaging : []) {
      const event = asRecord(rawEvent);
      if (!event) continue;
      const senderId = asString(asRecord(event.sender)?.id);
      const recipientId = asString(asRecord(event.recipient)?.id);
      if (!senderId || !recipientId) continue;
      const createdAt = parseDate(event.timestamp, fallbackDate);
      const message = asRecord(event.message);
      const postback = asRecord(event.postback);

      if (message) {
        const mid = asString(message.mid);
        if (!mid) continue; // dedupe key is required
        const isEcho: boolean = message.is_echo === true || senderId === accountExternalId;
        const attachments = Array.isArray(message.attachments)
          ? message.attachments
          : null;
        const text = asString(message.text) ?? attachmentText(attachments);
        const participantId: string = isEcho ? recipientId : senderId;
        if (participantId === accountExternalId) continue;
        events.push({
          platform,
          accountExternalId,
          eventType: `${object}/messages`,
          message: {
            platform,
            providerMessageId: mid,
            participantId,
            participantName:
              platform === "instagram" ? "Instagram user" : "Messenger user",
            direction: isEcho ? "outbound" : "inbound",
            senderId,
            senderName: null,
            text,
            attachments,
            isEcho,
            providerCreatedAt: createdAt,
          },
        });
      } else if (postback) {
        const title = asString(postback.title);
        const payloadText = asString(postback.payload);
        const text = title ?? payloadText;
        if (!text || senderId === accountExternalId) continue;
        events.push({
          platform,
          accountExternalId,
          eventType: `${object}/messaging_postbacks`,
          message: {
            platform,
            // Postbacks may lack mid; synthesize a stable dedupe id.
            providerMessageId:
              asString(postback.mid) ??
              `postback:${senderId}:${createdAt.getTime()}:${payloadText ?? title}`,
            participantId: senderId,
            participantName:
              platform === "instagram" ? "Instagram user" : "Messenger user",
            direction: "inbound",
            senderId,
            senderName: null,
            text: `[button] ${text}`,
            attachments: null,
            isEcho: false,
            providerCreatedAt: createdAt,
          },
        });
      }
      // delivery / read / optin etc. intentionally ignored.
    }
  }
  return events;
}

/* ------------------------------------------------------------------ */
/* Graph conversation sync normalization                               */
/* ------------------------------------------------------------------ */

export interface NormalizedConversation {
  providerConversationId: string;
  participantId: string;
  participantName: string;
  unreadCount: number | null;
  updatedAt: Date | null;
  messages: NormalizedMessage[];
}

/**
 * Normalize one Graph conversation:
 * GET /{page-id}/conversations?platform=messenger|instagram
 *   &fields=id,updated_time,unread_count,participants{id,name,username},
 *           messages.limit(20){id,message,from,to,created_time,attachments}
 * ownIds = Page id and/or IG id, used to pick the other participant
 * and message direction. Returns null when no participant is found.
 */
export function normalizeGraphConversation(
  raw: unknown,
  platform: MessagePlatform,
  ownIds: string[],
): NormalizedConversation | null {
  const conv = asRecord(raw);
  const providerConversationId = asString(conv?.id);
  if (!conv || !providerConversationId) return null;
  const own = new Set(ownIds.filter(Boolean));

  const participants = Array.isArray(asRecord(conv.participants)?.data)
    ? (asRecord(conv.participants)!.data as unknown[])
    : [];
  let participantId: string | null = null;
  let participantName: string | null = null;
  for (const rawP of participants) {
    const p = asRecord(rawP);
    const id = asString(p?.id);
    if (!id || own.has(id)) continue;
    participantId = id;
    const username = asString(p?.username);
    participantName =
      asString(p?.name) ??
      (username ? `@${username.replace(/^@/, "")}` : null);
    break;
  }
  if (!participantId) return null;
  participantName ??=
    platform === "instagram" ? "Instagram user" : "Messenger user";

  const rawMessages = Array.isArray(asRecord(conv.messages)?.data)
    ? (asRecord(conv.messages)!.data as unknown[])
    : [];
  const messages: NormalizedMessage[] = [];
  for (const rawM of rawMessages) {
    const m = asRecord(rawM);
    const mid = asString(m?.id);
    if (!m || !mid) continue;
    const from = asRecord(m.from);
    const senderId = asString(from?.id) ?? participantId;
    const outbound = own.has(senderId);
    const attachments = Array.isArray(asRecord(m.attachments)?.data)
      ? (asRecord(m.attachments)!.data as unknown[])
      : null;
    messages.push({
      platform,
      providerMessageId: mid,
      participantId,
      participantName,
      direction: outbound ? "outbound" : "inbound",
      senderId,
      senderName: asString(from?.name),
      text: asString(m.message) ?? attachmentText(attachments),
      attachments,
      isEcho: outbound,
      providerCreatedAt: parseDate(m.created_time),
    });
  }

  return {
    providerConversationId,
    participantId,
    participantName,
    unreadCount:
      typeof conv.unread_count === "number" ? conv.unread_count : null,
    updatedAt: conv.updated_time ? parseDate(conv.updated_time) : null,
    messages,
  };
}

/* ------------------------------------------------------------------ */
/* 24-hour window + Send API                                           */
/* ------------------------------------------------------------------ */

export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Meta standard messaging window: a RESPONSE reply is only allowed
 * within 24 hours of the person's last inbound message. Outside it
 * Meta rejects the send (and messaging tags need separate approval),
 * so we block honestly instead of pretending it sent.
 */
export function replyWindowState(
  lastInboundAt: Date | null,
  now: Date = new Date(),
): { open: boolean; closesAt: Date | null; error: string | null } {
  if (!lastInboundAt) {
    return {
      open: false,
      closesAt: null,
      error:
        "No inbound message from this person yet — Meta only allows replies within 24 hours of their last message. Ask them to message the Page/account first.",
    };
  }
  const closesAt = new Date(lastInboundAt.getTime() + REPLY_WINDOW_MS);
  if (now.getTime() > closesAt.getTime()) {
    return {
      open: false,
      closesAt,
      error: `Meta's 24-hour reply window closed at ${closesAt.toISOString()} (24h after their last message). The reply was not sent — they need to message again, or reply manually in Meta Business Suite.`,
    };
  }
  return { open: true, closesAt, error: null };
}

/** Send API payload: POST /{page-id}/messages (form-encoded). */
export function buildSendMessageParams(
  participantId: string,
  text: string,
): Record<string, string> {
  return {
    recipient: JSON.stringify({ id: participantId }),
    messaging_type: "RESPONSE",
    message: JSON.stringify({ text }),
  };
}
