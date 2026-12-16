import "server-only";
import type { Conversation, SocialAccount } from "@prisma/client";
import { prisma } from "@/lib/db";
import { decryptToken } from "@/lib/crypto";
import { META_GRAPH_VERSION } from "@/lib/providers/meta";
import {
  buildSendMessageParams,
  normalizeGraphConversation,
  replyWindowState,
  type MessagePlatform,
  type NormalizedConversation,
  type NormalizedMessage,
} from "@/lib/messages";

/**
 * Messenger + Instagram DM sync / send (server-only).
 *
 * Permissions: pages_messaging (Messenger) and
 * instagram_manage_messages (IG DM), added to META_SCOPES — accounts
 * connected before this must reconnect once, and the Meta app needs
 * the messaging webhook fields subscribed (Page: messages +
 * messaging_postbacks; Instagram: messages). While the app is
 * unpublished only own/tester accounts work; customers need App
 * Review. Failures are typed results, never thrown to the UI, and
 * one account/platform failing never blocks the others.
 *
 * IG note: IG rows store the linked Page token, and both conversation
 * sync (/{page}/conversations?platform=instagram) and sending
 * (/{page}/messages) go through the Page. The Page is resolved as
 * the connected Facebook account of the same client; without one we
 * say so honestly instead of guessing.
 */

const GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
const CONVERSATIONS_PER_SYNC = 25;
const MESSAGES_PER_CONVERSATION = 20;

export type MessageActionResult =
  | { ok: true; providerMessageId?: string }
  | { ok: false; error: string };

export interface MessageSyncResult {
  ok: boolean;
  accountId: string;
  accountName: string;
  platform: MessagePlatform;
  conversations: number;
  messages: number;
  created: number;
  error?: string;
}

interface GraphErrorBody {
  error?: { message?: string; code?: number };
}

class GraphMessageError extends Error {
  readonly code: number | null;
  constructor(message: string, code: number | null) {
    super(message);
    this.code = code;
  }
}

async function graphRequest<T>(
  path: string,
  accessToken: string,
  options: { method?: "GET" | "POST"; params?: Record<string, string> } = {},
): Promise<T> {
  const params = { ...(options.params ?? {}), access_token: accessToken };
  let response: Response;
  try {
    if (options.method === "POST") {
      response = await fetch(`${GRAPH_BASE}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(params).toString(),
        cache: "no-store",
      });
    } else {
      const url = new URL(`${GRAPH_BASE}${path}`);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      response = await fetch(url, { cache: "no-store" });
    }
  } catch {
    throw new GraphMessageError(
      "Could not reach Meta Graph API. Please try again.",
      null,
    );
  }
  const body = (await response.json().catch(() => ({}))) as T & GraphErrorBody;
  if (!response.ok || body.error) {
    const code = body.error?.code ?? null;
    let message =
      body.error?.message ?? `Meta Graph API error (HTTP ${response.status}).`;
    if (code === 200 || code === 10) {
      message +=
        " This usually means the account was connected before messaging permissions (pages_messaging / instagram_manage_messages) were added — reconnect it from the Accounts page.";
    }
    if (code === 190) {
      message += " The access token is invalid or expired — reconnect the account.";
    }
    // 10 / 2018278 etc. also cover the 24h window on Meta's side.
    if (/24|window|outside.*allowed/i.test(message)) {
      message +=
        " (Meta's 24-hour reply window: replies are only allowed within 24 hours of the person's last message.)";
    }
    throw new GraphMessageError(message, code);
  }
  return body;
}

function accountToken(account: SocialAccount): string {
  if (!account.accessTokenEncrypted) {
    throw new GraphMessageError(
      `${account.name} has no stored token — reconnect it from the Accounts page.`,
      null,
    );
  }
  return decryptToken(account.accessTokenEncrypted);
}

/** Resolve the Facebook Page account that carries messaging for a client. */
async function resolvePageAccount(
  account: SocialAccount,
): Promise<SocialAccount> {
  if (account.platform === "facebook") return account;
  const page = await prisma.socialAccount.findFirst({
    where: {
      workspaceId: account.workspaceId,
      clientId: account.clientId,
      platform: "facebook",
      status: "connected",
    },
    orderBy: { createdAt: "asc" },
  });
  if (!page) {
    throw new GraphMessageError(
      `Instagram DM for ${account.name} goes through its linked Facebook Page, but no connected Page was found for this brand — connect/reconnect the Page from the Accounts page.`,
      null,
    );
  }
  return page;
}

/**
 * Insert one normalized message (dedupe by mid) and roll the
 * conversation forward. Human state is preserved: a resolved thread
 * only reopens when a genuinely newer inbound message arrives;
 * unread only grows on new inbound messages (never echoes/outbound,
 * never on redelivery of an already-stored mid).
 */
export async function upsertNormalizedMessage(
  account: Pick<SocialAccount, "id" | "workspaceId" | "clientId">,
  normalized: NormalizedMessage,
  options: {
    providerConversationId?: string | null;
    unreadCount?: number | null;
    countUnread?: boolean;
  } = {},
): Promise<"created" | "duplicate"> {
  const existingMessage = await prisma.message.findUnique({
    where: {
      socialAccountId_providerMessageId: {
        socialAccountId: account.id,
        providerMessageId: normalized.providerMessageId,
      },
    },
    select: { id: true },
  });

  const conversation = await prisma.conversation.upsert({
    where: {
      socialAccountId_platform_participantId: {
        socialAccountId: account.id,
        platform: normalized.platform,
        participantId: normalized.participantId,
      },
    },
    create: {
      workspaceId: account.workspaceId,
      clientId: account.clientId,
      socialAccountId: account.id,
      platform: normalized.platform,
      providerConversationId: options.providerConversationId ?? null,
      participantId: normalized.participantId,
      participantName: normalized.participantName,
      unreadCount:
        options.unreadCount ??
        (normalized.direction === "inbound" && options.countUnread !== false
          ? 1
          : 0),
      lastMessageAt: normalized.providerCreatedAt,
      lastInboundAt:
        normalized.direction === "inbound" ? normalized.providerCreatedAt : null,
      lastMessagePreview: normalized.text.slice(0, 200) || null,
    },
    update: {
      providerConversationId: options.providerConversationId ?? undefined,
      // Keep a real synced name over webhook placeholders.
      participantName:
        normalized.participantName.endsWith(" user") ? undefined : normalized.participantName,
    },
  });

  if (existingMessage) return "duplicate";

  await prisma.message.create({
    data: {
      workspaceId: account.workspaceId,
      clientId: account.clientId,
      socialAccountId: account.id,
      conversationId: conversation.id,
      platform: normalized.platform,
      providerMessageId: normalized.providerMessageId,
      direction: normalized.direction,
      senderId: normalized.senderId,
      senderName: normalized.senderName,
      text: normalized.text,
      attachments: (normalized.attachments as object[] | null) ?? undefined,
      isEcho: normalized.isEcho,
      providerCreatedAt: normalized.providerCreatedAt,
    },
  });

  const isNewer =
    !conversation.lastMessageAt ||
    normalized.providerCreatedAt >= conversation.lastMessageAt;
  const reopen =
    normalized.direction === "inbound" &&
    conversation.status === "resolved" &&
    (!conversation.resolvedAt ||
      normalized.providerCreatedAt > conversation.resolvedAt);
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      ...(isNewer
        ? {
            lastMessageAt: normalized.providerCreatedAt,
            lastMessagePreview: normalized.text.slice(0, 200) || null,
          }
        : {}),
      ...(normalized.direction === "inbound" &&
      (!conversation.lastInboundAt ||
        normalized.providerCreatedAt > conversation.lastInboundAt)
        ? { lastInboundAt: normalized.providerCreatedAt }
        : {}),
      ...(options.unreadCount != null
        ? { unreadCount: options.unreadCount }
        : normalized.direction === "inbound" && options.countUnread !== false
          ? { unreadCount: { increment: 1 } }
          : {}),
      ...(reopen ? { status: "open" as const, resolvedAt: null } : {}),
    },
  });
  return "created";
}

async function upsertSyncedConversation(
  account: SocialAccount,
  platform: MessagePlatform,
  conv: NormalizedConversation,
): Promise<{ messages: number; created: number }> {
  let created = 0;
  // Oldest first so unread/last-message rollup ends in the right state.
  const sorted = [...conv.messages].sort(
    (a, b) => a.providerCreatedAt.getTime() - b.providerCreatedAt.getTime(),
  );
  if (sorted.length === 0) {
    // Still record the thread so it appears in the list.
    await prisma.conversation.upsert({
      where: {
        socialAccountId_platform_participantId: {
          socialAccountId: account.id,
          platform,
          participantId: conv.participantId,
        },
      },
      create: {
        workspaceId: account.workspaceId,
        clientId: account.clientId,
        socialAccountId: account.id,
        platform,
        providerConversationId: conv.providerConversationId,
        participantId: conv.participantId,
        participantName: conv.participantName,
        unreadCount: conv.unreadCount ?? 0,
        lastMessageAt: conv.updatedAt,
      },
      update: {
        providerConversationId: conv.providerConversationId,
        participantName: conv.participantName,
        unreadCount: conv.unreadCount ?? undefined,
      },
    });
    return { messages: 0, created: 0 };
  }
  for (const [i, message] of sorted.entries()) {
    const outcome = await upsertNormalizedMessage(account, message, {
      providerConversationId: conv.providerConversationId,
      // Apply Meta's unread count once, on the last message; synced
      // history must not inflate unread one-by-one.
      unreadCount: i === sorted.length - 1 ? conv.unreadCount : null,
      countUnread: false,
    });
    if (outcome === "created") created += 1;
  }
  return { messages: sorted.length, created };
}

/**
 * Sync conversations for one connected account. Facebook accounts
 * sync Messenger; Instagram accounts sync IG DM through their linked
 * Page. Fault-tolerant: returns a typed result instead of throwing.
 */
export async function syncAccountConversations(
  account: SocialAccount,
): Promise<MessageSyncResult> {
  const platform: MessagePlatform =
    account.platform === "instagram" ? "instagram" : "messenger";
  const base: MessageSyncResult = {
    ok: false,
    accountId: account.id,
    accountName: account.name,
    platform,
    conversations: 0,
    messages: 0,
    created: 0,
  };
  try {
    const page = await resolvePageAccount(account);
    const token = accountToken(page);
    const fields = [
      "id",
      "updated_time",
      "unread_count",
      "participants{id,name,username}",
      `messages.limit(${MESSAGES_PER_CONVERSATION}){id,message,from,to,created_time,attachments}`,
    ].join(",");
    const result = await graphRequest<{ data?: unknown[] }>(
      `/${page.externalId}/conversations`,
      token,
      {
        params: {
          platform,
          fields,
          limit: String(CONVERSATIONS_PER_SYNC),
        },
      },
    );
    const ownIds = [page.externalId, account.externalId];
    for (const raw of result.data ?? []) {
      const conv = normalizeGraphConversation(raw, platform, ownIds);
      if (!conv) continue;
      try {
        const outcome = await upsertSyncedConversation(account, platform, conv);
        base.conversations += 1;
        base.messages += outcome.messages;
        base.created += outcome.created;
      } catch {
        // One bad conversation must not fail the whole sync.
      }
    }
    base.ok = true;
    await prisma.socialAccount.update({
      where: { id: account.id },
      data: { lastSyncedAt: new Date() },
    });
    return base;
  } catch (error) {
    return {
      ...base,
      error:
        error instanceof Error
          ? error.message
          : "Message sync failed unexpectedly.",
    };
  }
}

/**
 * Send a reply in an existing conversation via the Send API
 * (POST /{page-id}/messages, messaging_type=RESPONSE). Blocked
 * honestly outside Meta's 24-hour window; on success the outbound
 * message is stored locally (the webhook echo dedupes by mid).
 */
export async function sendConversationReply(
  account: SocialAccount,
  conversation: Conversation,
  text: string,
): Promise<MessageActionResult> {
  const window = replyWindowState(conversation.lastInboundAt);
  if (!window.open) return { ok: false, error: window.error! };
  try {
    const page = await resolvePageAccount(account);
    const token = accountToken(page);
    const result = await graphRequest<{ message_id?: string }>(
      `/${page.externalId}/messages`,
      token,
      {
        method: "POST",
        params: buildSendMessageParams(conversation.participantId, text),
      },
    );
    const now = new Date();
    await upsertNormalizedMessage(
      account,
      {
        platform: conversation.platform,
        providerMessageId:
          result.message_id ?? `local:${conversation.id}:${now.getTime()}`,
        participantId: conversation.participantId,
        participantName: conversation.participantName,
        direction: "outbound",
        senderId: account.externalId,
        senderName: account.name,
        text,
        attachments: null,
        isEcho: true,
        providerCreatedAt: now,
      },
      { countUnread: false },
    );
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { unreadCount: 0 },
    });
    return { ok: true, providerMessageId: result.message_id };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error ? error.message : "Send failed unexpectedly.",
    };
  }
}
