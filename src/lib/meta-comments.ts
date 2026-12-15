import "server-only";
import type { Comment, SocialAccount } from "@prisma/client";
import { prisma } from "@/lib/db";
import { decryptToken } from "@/lib/crypto";
import { META_GRAPH_VERSION } from "@/lib/providers/meta";
import {
  normalizeFacebookComment,
  normalizeInstagramComment,
  type NormalizedComment,
} from "@/lib/comments";

/**
 * Meta Graph comment sync / reply / hide (M6), server-only.
 *
 * Permissions: reading Page comments works with pages_read_engagement;
 * replying/hiding needs pages_manage_engagement (FB) and
 * instagram_manage_comments (IG), added to META_SCOPES in M6 — accounts
 * connected before M6 must reconnect once. Permission failures surface
 * as typed { ok: false, error } results, never thrown to the UI.
 *
 * Own comments (the Page/account replying) are skipped during sync:
 * the reply action records them locally with correct attribution.
 */

const GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
const POSTS_PER_SYNC = 10;
const COMMENTS_PER_POST = 50;

export type CommentActionResult =
  | { ok: true; providerReplyId?: string }
  | { ok: false; error: string };

export interface SyncResult {
  ok: boolean;
  accountId: string;
  accountName: string;
  fetched: number;
  created: number;
  updated: number;
  error?: string;
}

interface GraphErrorBody {
  error?: { message?: string; code?: number };
}

class GraphCommentError extends Error {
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
      for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, value);
      }
      response = await fetch(url, { cache: "no-store" });
    }
  } catch {
    throw new GraphCommentError("Could not reach Meta Graph API. Please try again.", null);
  }
  const body = (await response.json().catch(() => ({}))) as T & GraphErrorBody;
  if (!response.ok || body.error) {
    // Never include tokens/params — only Meta's message + code.
    const code = body.error?.code ?? null;
    let message = body.error?.message ?? `Meta Graph API error (HTTP ${response.status}).`;
    if (code === 200 || code === 10) {
      message +=
        " This usually means the account was connected before comment permissions were added — reconnect it from the Accounts page.";
    }
    if (code === 190) {
      message += " The access token is invalid or expired — reconnect the account.";
    }
    throw new GraphCommentError(message, code);
  }
  return body;
}

function accountToken(account: SocialAccount): string {
  if (!account.accessTokenEncrypted) {
    throw new GraphCommentError(
      `${account.name} has no stored token — reconnect it from the Accounts page.`,
      null,
    );
  }
  return decryptToken(account.accessTokenEncrypted);
}

/**
 * Insert or refresh one normalized comment for an account.
 * Refresh preserves human state: status, assignee, repliedAt, and a
 * manually-set lead flag are never overwritten by sync/webhooks.
 */
export async function upsertNormalizedComment(
  account: Pick<SocialAccount, "id" | "workspaceId" | "clientId">,
  normalized: NormalizedComment,
): Promise<"created" | "updated"> {
  const existing = await prisma.comment.findUnique({
    where: {
      socialAccountId_providerCommentId: {
        socialAccountId: account.id,
        providerCommentId: normalized.providerCommentId,
      },
    },
    select: { id: true, isLead: true, leadReason: true },
  });

  if (!existing) {
    await prisma.comment.create({
      data: {
        workspaceId: account.workspaceId,
        clientId: account.clientId,
        socialAccountId: account.id,
        provider: normalized.provider,
        providerCommentId: normalized.providerCommentId,
        providerPostId: normalized.providerPostId,
        parentProviderId: normalized.parentProviderId,
        authorName: normalized.authorName,
        authorId: normalized.authorId,
        text: normalized.text,
        permalink: normalized.permalink,
        isLead: normalized.isLead,
        leadReason: normalized.leadReason,
        providerCreatedAt: normalized.providerCreatedAt,
      },
    });
    return "created";
  }

  await prisma.comment.update({
    where: { id: existing.id },
    data: {
      authorName: normalized.authorName,
      authorId: normalized.authorId ?? undefined,
      text: normalized.text,
      permalink: normalized.permalink ?? undefined,
      // Lead detection can upgrade, never silently un-flag a human's call.
      isLead: existing.isLead || normalized.isLead,
      leadReason: existing.leadReason ?? normalized.leadReason,
    },
  });
  return "updated";
}

interface GraphList<T> {
  data?: T[];
}

/** Sync recent comments for one connected FB Page / IG account. */
export async function syncAccountComments(account: SocialAccount): Promise<SyncResult> {
  const base: SyncResult = {
    ok: false,
    accountId: account.id,
    accountName: account.name,
    fetched: 0,
    created: 0,
    updated: 0,
  };
  try {
    const token = accountToken(account);
    const normalized: NormalizedComment[] = [];

    if (account.platform === "facebook") {
      const posts = await graphRequest<GraphList<{ id: string }>>(
        `/${account.externalId}/posts`,
        token,
        { params: { fields: "id,created_time", limit: String(POSTS_PER_SYNC) } },
      );
      for (const post of posts.data ?? []) {
        const comments = await graphRequest<GraphList<unknown>>(
          `/${post.id}/comments`,
          token,
          {
            params: {
              fields: "id,message,from,created_time,permalink_url,parent",
              limit: String(COMMENTS_PER_POST),
              order: "reverse_chronological",
            },
          },
        );
        for (const raw of comments.data ?? []) {
          const comment = normalizeFacebookComment(raw, post.id);
          if (!comment) continue;
          if (comment.authorId === account.externalId) continue; // own reply
          normalized.push(comment);
        }
      }
    } else {
      const media = await graphRequest<GraphList<{ id: string }>>(
        `/${account.externalId}/media`,
        token,
        { params: { fields: "id,timestamp", limit: String(POSTS_PER_SYNC) } },
      );
      for (const item of media.data ?? []) {
        const comments = await graphRequest<GraphList<unknown>>(
          `/${item.id}/comments`,
          token,
          {
            params: {
              fields: "id,text,username,timestamp",
              limit: String(COMMENTS_PER_POST),
            },
          },
        );
        for (const raw of comments.data ?? []) {
          const comment = normalizeInstagramComment(raw, item.id);
          if (!comment) continue;
          if (
            account.username &&
            comment.authorName.toLowerCase() === `@${account.username.toLowerCase()}`
          ) {
            continue; // own reply
          }
          normalized.push(comment);
        }
      }
    }

    for (const comment of normalized) {
      const outcome = await upsertNormalizedComment(account, comment);
      if (outcome === "created") base.created += 1;
      else base.updated += 1;
    }
    base.fetched = normalized.length;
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
        error instanceof Error ? error.message : "Comment sync failed unexpectedly.",
    };
  }
}

/** Reply to a comment as the Page / IG account. */
export async function replyToComment(
  account: SocialAccount,
  comment: Pick<Comment, "providerCommentId" | "provider">,
  text: string,
): Promise<CommentActionResult> {
  try {
    const token = accountToken(account);
    const path =
      comment.provider === "instagram"
        ? `/${comment.providerCommentId}/replies`
        : `/${comment.providerCommentId}/comments`;
    const result = await graphRequest<{ id?: string }>(path, token, {
      method: "POST",
      params: { message: text },
    });
    return { ok: true, providerReplyId: result.id };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Reply failed unexpectedly.",
    };
  }
}

/** Hide a comment (spam/abuse) on Facebook or Instagram. */
export async function hideComment(
  account: SocialAccount,
  comment: Pick<Comment, "providerCommentId" | "provider">,
): Promise<CommentActionResult> {
  try {
    const token = accountToken(account);
    if (comment.provider === "instagram") {
      await graphRequest(`/${comment.providerCommentId}`, token, {
        method: "POST",
        params: { hide: "true" },
      });
    } else {
      await graphRequest(`/${comment.providerCommentId}`, token, {
        method: "POST",
        params: { is_hidden: "true" },
      });
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Hide failed unexpectedly.",
    };
  }
}

/**
 * Post the user-written first comment on a just-published post/media
 * as the Page / IG account (Phase 1). Best-effort: typed result,
 * never throws. FB: POST /{post-id}/comments; IG: POST
 * /{media-id}/comments. Needs pages_manage_engagement /
 * instagram_manage_comments (same scopes as reply).
 */
export async function postFirstComment(
  account: Pick<SocialAccount, "name" | "accessTokenEncrypted">,
  externalPostId: string,
  text: string,
): Promise<CommentActionResult> {
  try {
    const token = accountToken(account as SocialAccount);
    const result = await graphRequest<{ id?: string }>(
      `/${externalPostId}/comments`,
      token,
      { method: "POST", params: { message: text } },
    );
    return { ok: true, providerReplyId: result.id };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "First comment failed unexpectedly.",
    };
  }
}
