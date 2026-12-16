"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  hideComment,
  replyToComment,
  syncAccountComments,
} from "@/lib/meta-comments";
import {
  sendConversationReply,
  syncAccountConversations,
} from "@/lib/meta-messages";
import {
  EDITOR_ROLES,
  MANAGER_ROLES,
  getClientForUser,
  requireUser,
  requireWorkspaceMember,
} from "@/lib/tenant";

/**
 * Comments inbox actions (M6). Tenant isolation on every action: the
 * comment/client must belong to a workspace the user is a member of.
 * Role gates: reply/resolve/lead/assign/saved-replies editor+;
 * hide/sync/delete-saved-reply manager+. Every provider action writes
 * a JobLog audit entry. Provider failures are reported honestly and
 * leave local status unchanged.
 */

function backToInbox(formData: FormData, params: Record<string, string>): never {
  const search = new URLSearchParams();
  for (const key of ["platform", "status", "lead", "commentId", "conversationId", "view", "q", "range", "sort", "page", "tab"]) {
    const value = String(formData.get(key) ?? "");
    if (value) search.set(key, value);
  }
  for (const [key, value] of Object.entries(params)) search.set(key, value);
  redirect(`/dashboard/inbox?${search.toString()}`);
}

async function loadCommentForUser(userId: string, commentId: string) {
  return prisma.comment.findFirst({
    where: {
      id: commentId,
      workspace: { members: { some: { userId } } },
    },
    include: { socialAccount: true },
  });
}

async function audit(
  type: string,
  refId: string,
  status: string,
  message: string,
  metadata: Prisma.InputJsonValue,
) {
  await prisma.jobLog.create({ data: { type, refId, status, message, metadata } });
}

/** Sync comments for all connected accounts of the active client. */
export async function syncCommentsAction(formData: FormData) {
  const user = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  const client = await getClientForUser(user.id, clientId);
  if (!client) throw new Error("Client not found in your workspaces.");
  await requireWorkspaceMember(user.id, client.workspaceId, MANAGER_ROLES);

  const accounts = await prisma.socialAccount.findMany({
    where: {
      workspaceId: client.workspaceId,
      clientId: client.id,
      status: "connected",
    },
    orderBy: { platform: "asc" },
  });
  if (accounts.length === 0) {
    backToInbox(formData, {
      error: "No connected accounts for this client. Connect Meta from the Accounts page first.",
    });
  }

  const results = [];
  for (const account of accounts) {
    results.push(await syncAccountComments(account));
  }
  const created = results.reduce((sum, r) => sum + r.created, 0);
  const fetched = results.reduce((sum, r) => sum + r.fetched, 0);
  const failures = results.filter((r) => !r.ok);

  await audit(
    "comment_sync",
    client.id,
    failures.length === 0 ? "synced" : "partial",
    `Comment sync for ${client.name}: ${fetched} fetched, ${created} new, ${failures.length} account(s) failed.`,
    {
      workspaceId: client.workspaceId,
      clientId: client.id,
      accounts: results.map((r) => ({
        name: r.accountName,
        ok: r.ok,
        fetched: r.fetched,
        created: r.created,
        error: r.error ?? null,
      })),
    },
  );
  revalidatePath("/dashboard/inbox");
  revalidatePath("/dashboard");

  if (failures.length > 0) {
    backToInbox(formData, {
      error: `Sync finished with errors: ${failures
        .map((r) => `${r.accountName}: ${r.error}`)
        .join(" · ")}`,
      msg: created > 0 ? `${created} new comment(s) synced.` : "",
    });
  }
  backToInbox(formData, {
    msg: `Synced ${fetched} comment(s) from ${accounts.length} account(s); ${created} new.`,
  });
}

/** Reply to the selected comment as the Page / IG account. */
export async function replyCommentAction(formData: FormData) {
  const user = await requireUser();
  const commentId = String(formData.get("commentId") ?? "");
  const text = String(formData.get("replyText") ?? "").trim();
  if (!text) backToInbox(formData, { error: "Write a reply first." });
  if (text.length > 2000) {
    backToInbox(formData, { error: "Reply is too long (max 2000 characters)." });
  }

  const comment = await loadCommentForUser(user.id, commentId);
  if (!comment) throw new Error("Comment not found in your workspaces.");
  await requireWorkspaceMember(user.id, comment.workspaceId, EDITOR_ROLES);

  const result = await replyToComment(comment.socialAccount, comment, text);
  if (!result.ok) {
    await audit("comment_reply", comment.id, "failed", `Reply failed: ${result.error}`, {
      workspaceId: comment.workspaceId,
      clientId: comment.clientId,
    });
    backToInbox(formData, { error: `Reply was not sent: ${result.error}` });
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.comment.update({
      where: { id: comment.id },
      data: { status: "replied", repliedAt: now },
    });
    if (result.providerReplyId) {
      // Record our own reply locally (sync/webhooks skip own comments).
      await tx.comment.upsert({
        where: {
          socialAccountId_providerCommentId: {
            socialAccountId: comment.socialAccountId,
            providerCommentId: result.providerReplyId,
          },
        },
        update: { text },
        create: {
          workspaceId: comment.workspaceId,
          clientId: comment.clientId,
          socialAccountId: comment.socialAccountId,
          provider: comment.provider,
          providerCommentId: result.providerReplyId,
          providerPostId: comment.providerPostId,
          parentProviderId: comment.providerCommentId,
          authorName: comment.socialAccount.name,
          authorId: comment.socialAccount.externalId,
          text,
          status: "replied",
          repliedAt: now,
          providerCreatedAt: now,
        },
      });
    }
    await tx.jobLog.create({
      data: {
        type: "comment_reply",
        refId: comment.id,
        status: "replied",
        message: `Replied to ${comment.authorName} on ${comment.provider} as ${comment.socialAccount.name}.`,
        metadata: {
          workspaceId: comment.workspaceId,
          clientId: comment.clientId,
          providerReplyId: result.providerReplyId ?? null,
        },
      },
    });
  });
  revalidatePath("/dashboard/inbox");
  revalidatePath("/dashboard");
  backToInbox(formData, { msg: "Reply sent as the Page/account." });
}

/** Hide / resolve / reopen / lead-toggle / assign one comment. */
export async function commentModerationAction(formData: FormData) {
  const user = await requireUser();
  const commentId = String(formData.get("commentId") ?? "");
  const intent = String(formData.get("intent") ?? "");

  const comment = await loadCommentForUser(user.id, commentId);
  if (!comment) throw new Error("Comment not found in your workspaces.");

  if (intent === "hide") {
    await requireWorkspaceMember(user.id, comment.workspaceId, MANAGER_ROLES);
    const result = await hideComment(comment.socialAccount, comment);
    if (!result.ok) {
      await audit("comment_hide", comment.id, "failed", `Hide failed: ${result.error}`, {
        workspaceId: comment.workspaceId,
        clientId: comment.clientId,
      });
      backToInbox(formData, { error: `Comment was not hidden: ${result.error}` });
    }
    await prisma.comment.update({
      where: { id: comment.id },
      data: { status: "hidden" },
    });
    await audit("comment_hide", comment.id, "hidden", `Hid comment by ${comment.authorName}.`, {
      workspaceId: comment.workspaceId,
      clientId: comment.clientId,
    });
    revalidatePath("/dashboard/inbox");
    backToInbox(formData, { msg: "Comment hidden." });
  }

  await requireWorkspaceMember(user.id, comment.workspaceId, EDITOR_ROLES);

  if (intent === "resolve" || intent === "reopen") {
    const status = intent === "resolve" ? "resolved" : "open";
    await prisma.comment.update({ where: { id: comment.id }, data: { status } });
    await audit(`comment_${intent}`, comment.id, status, `Comment ${status} by ${user.email ?? user.id}.`, {
      workspaceId: comment.workspaceId,
      clientId: comment.clientId,
    });
    revalidatePath("/dashboard/inbox");
    revalidatePath("/dashboard");
    backToInbox(formData, { msg: intent === "resolve" ? "Marked resolved." : "Reopened." });
  }

  if (intent === "lead") {
    const isLead = !comment.isLead;
    await prisma.comment.update({
      where: { id: comment.id },
      data: {
        isLead,
        leadReason: isLead ? (comment.leadReason ?? "flagged manually") : null,
      },
    });
    await audit("comment_lead", comment.id, isLead ? "lead" : "not_lead", `Lead flag ${isLead ? "set" : "cleared"}.`, {
      workspaceId: comment.workspaceId,
      clientId: comment.clientId,
    });
    revalidatePath("/dashboard/inbox");
    revalidatePath("/dashboard");
    backToInbox(formData, { msg: isLead ? "Flagged as lead." : "Lead flag removed." });
  }

  if (intent === "note") {
    const note = String(formData.get("internalNote") ?? "").trim().slice(0, 2000);
    await prisma.comment.update({ where: { id: comment.id }, data: { internalNote: note || null } });
    await audit("comment_note", comment.id, note ? "saved" : "cleared", "Internal note updated (team only).", {
      workspaceId: comment.workspaceId, clientId: comment.clientId,
    });
    revalidatePath("/dashboard/inbox");
    backToInbox(formData, { msg: "Internal note saved — team only, not sent to Meta.", tab: "note" });
  }

  if (intent === "assign") {
    const assigneeId = String(formData.get("assigneeId") ?? "");
    if (assigneeId) {
      const member = await prisma.workspaceMember.findUnique({
        where: {
          workspaceId_userId: { workspaceId: comment.workspaceId, userId: assigneeId },
        },
      });
      if (!member) backToInbox(formData, { error: "Assignee is not a workspace member." });
    }
    await prisma.comment.update({
      where: { id: comment.id },
      data: { assignedToId: assigneeId || null },
    });
    await audit("comment_assign", comment.id, assigneeId ? "assigned" : "unassigned", "Comment assignment updated.", {
      workspaceId: comment.workspaceId,
      clientId: comment.clientId,
      assigneeId: assigneeId || null,
    });
    revalidatePath("/dashboard/inbox");
    backToInbox(formData, { msg: assigneeId ? "Assigned." : "Unassigned." });
  }

  backToInbox(formData, { error: "Unknown inbox action." });
}

/** Create / update / delete a saved reply for the active client. */
export async function savedReplyAction(formData: FormData) {
  const user = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  const intent = String(formData.get("intent") ?? "create");
  const savedReplyId = String(formData.get("savedReplyId") ?? "");
  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const category = String(formData.get("category") ?? "").trim() || null;

  const client = await getClientForUser(user.id, clientId);
  if (!client) throw new Error("Client not found in your workspaces.");
  await requireWorkspaceMember(
    user.id,
    client.workspaceId,
    intent === "delete" ? MANAGER_ROLES : EDITOR_ROLES,
  );

  if (intent === "delete") {
    const deleted = await prisma.savedReply.deleteMany({
      where: {
        id: savedReplyId,
        workspaceId: client.workspaceId,
        clientId: client.id,
      },
    });
    if (deleted.count === 0) backToInbox(formData, { error: "Saved reply not found." });
    revalidatePath("/dashboard/inbox");
    backToInbox(formData, { msg: "Saved reply deleted." });
  }

  if (!title || !body) {
    backToInbox(formData, { error: "Saved reply needs a title and text." });
  }
  if (body.length > 2000) {
    backToInbox(formData, { error: "Saved reply is too long (max 2000 characters)." });
  }

  if (intent === "update") {
    const updated = await prisma.savedReply.updateMany({
      where: {
        id: savedReplyId,
        workspaceId: client.workspaceId,
        clientId: client.id,
      },
      data: { title, body, category },
    });
    if (updated.count === 0) backToInbox(formData, { error: "Saved reply not found." });
    revalidatePath("/dashboard/inbox");
    backToInbox(formData, { msg: "Saved reply updated." });
  }

  await prisma.savedReply.create({
    data: {
      workspaceId: client.workspaceId,
      clientId: client.id,
      title,
      body,
      category,
    },
  });
  revalidatePath("/dashboard/inbox");
  backToInbox(formData, { msg: "Saved reply added." });
}


/* ------------------------------------------------------------------ */
/* Messages inbox (Messenger + Instagram DM)                           */
/* ------------------------------------------------------------------ */

async function loadConversationForUser(userId: string, conversationId: string) {
  return prisma.conversation.findFirst({
    where: {
      id: conversationId,
      workspace: { members: { some: { userId } } },
    },
    include: { socialAccount: true },
  });
}

/** Sync Messenger + IG DM conversations for the active client. */
export async function syncMessagesAction(formData: FormData) {
  const user = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  const client = await getClientForUser(user.id, clientId);
  if (!client) throw new Error("Client not found in your workspaces.");
  await requireWorkspaceMember(user.id, client.workspaceId, MANAGER_ROLES);

  const accounts = await prisma.socialAccount.findMany({
    where: {
      workspaceId: client.workspaceId,
      clientId: client.id,
      status: "connected",
    },
    orderBy: { platform: "asc" },
  });
  if (accounts.length === 0) {
    backToInbox(formData, {
      view: "messages",
      error: "No connected accounts for this client. Connect Meta from the Accounts page first.",
    });
  }

  // Fault-tolerant per account/platform: one failure never blocks others.
  const results = [];
  for (const account of accounts) {
    results.push(await syncAccountConversations(account));
  }
  const conversations = results.reduce((sum, r) => sum + r.conversations, 0);
  const created = results.reduce((sum, r) => sum + r.created, 0);
  const failures = results.filter((r) => !r.ok);

  await audit(
    "message_sync",
    client.id,
    failures.length === 0 ? "synced" : "partial",
    `Message sync for ${client.name}: ${conversations} conversation(s), ${created} new message(s), ${failures.length} account(s) failed.`,
    {
      workspaceId: client.workspaceId,
      clientId: client.id,
      accounts: results.map((r) => ({
        name: r.accountName,
        platform: r.platform,
        ok: r.ok,
        conversations: r.conversations,
        created: r.created,
        error: r.error ?? null,
      })),
    },
  );
  revalidatePath("/dashboard/inbox");
  revalidatePath("/dashboard");

  if (failures.length > 0) {
    backToInbox(formData, {
      view: "messages",
      error: `Message sync finished with errors: ${failures
        .map((r) => `${r.accountName} (${r.platform}): ${r.error}`)
        .join(" · ")}`,
      msg: created > 0 ? `${created} new message(s) synced.` : "",
    });
  }
  backToInbox(formData, {
    view: "messages",
    msg: `Synced ${conversations} conversation(s) from ${accounts.length} account(s); ${created} new message(s).`,
  });
}

/** Reply in a Messenger / IG DM conversation (24h window enforced). */
export async function replyMessageAction(formData: FormData) {
  const user = await requireUser();
  const conversationId = String(formData.get("conversationId") ?? "");
  const text = String(formData.get("replyText") ?? "").trim();
  if (!text) backToInbox(formData, { view: "messages", error: "Write a reply first." });
  if (text.length > 2000) {
    backToInbox(formData, { view: "messages", error: "Reply is too long (max 2000 characters)." });
  }

  const conversation = await loadConversationForUser(user.id, conversationId);
  if (!conversation) throw new Error("Conversation not found in your workspaces.");
  await requireWorkspaceMember(user.id, conversation.workspaceId, EDITOR_ROLES);

  const result = await sendConversationReply(
    conversation.socialAccount,
    conversation,
    text,
  );
  await audit(
    "message_reply",
    conversation.id,
    result.ok ? "sent" : "failed",
    result.ok
      ? `Replied to ${conversation.participantName} on ${conversation.platform} as ${conversation.socialAccount.name}.`
      : `Message reply failed: ${result.error}`,
    {
      workspaceId: conversation.workspaceId,
      clientId: conversation.clientId,
      platform: conversation.platform,
      providerMessageId: result.ok ? (result.providerMessageId ?? null) : null,
    },
  );
  revalidatePath("/dashboard/inbox");
  revalidatePath("/dashboard");
  if (!result.ok) {
    backToInbox(formData, {
      view: "messages",
      error: `Reply was not sent: ${result.error}`,
    });
  }
  backToInbox(formData, { view: "messages", msg: "Reply sent." });
}

/** Resolve / reopen / mark-read one conversation. */
export async function conversationModerationAction(formData: FormData) {
  const user = await requireUser();
  const conversationId = String(formData.get("conversationId") ?? "");
  const intent = String(formData.get("intent") ?? "");

  const conversation = await loadConversationForUser(user.id, conversationId);
  if (!conversation) throw new Error("Conversation not found in your workspaces.");
  await requireWorkspaceMember(user.id, conversation.workspaceId, EDITOR_ROLES);

  if (intent === "resolve" || intent === "reopen") {
    const resolved = intent === "resolve";
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        status: resolved ? "resolved" : "open",
        resolvedAt: resolved ? new Date() : null,
        ...(resolved ? { unreadCount: 0 } : {}),
      },
    });
    await audit(
      `conversation_${intent}`,
      conversation.id,
      resolved ? "resolved" : "open",
      `Conversation with ${conversation.participantName} ${resolved ? "resolved" : "reopened"} by ${user.email ?? user.id}.`,
      { workspaceId: conversation.workspaceId, clientId: conversation.clientId },
    );
    revalidatePath("/dashboard/inbox");
    revalidatePath("/dashboard");
    backToInbox(formData, {
      view: "messages",
      msg: resolved ? "Conversation marked resolved." : "Conversation reopened.",
    });
  }

  if (intent === "read") {
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { unreadCount: 0 },
    });
    revalidatePath("/dashboard/inbox");
    revalidatePath("/dashboard");
    backToInbox(formData, { view: "messages", msg: "Marked as read." });
  }

  backToInbox(formData, { view: "messages", error: "Unknown conversation action." });
}
