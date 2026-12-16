import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import {
  parseWebhookPayload,
  verifyWebhookSignature,
  webhookEventType,
} from "@/lib/comments";
import { upsertNormalizedComment } from "@/lib/meta-comments";
import { parseMessagingWebhookPayload } from "@/lib/messages";
import { upsertNormalizedMessage } from "@/lib/meta-messages";

/**
 * Meta webhook receiver (M6 comments inbox).
 *
 * Setup (Meta app dashboard → Webhooks):
 * - Callback URL: https://<your-domain>/api/webhooks/meta
 * - Verify token: the META_WEBHOOK_VERIFY_TOKEN env value
 * - Subscribe the Page object fields "feed", "messages" and
 *   "messaging_postbacks", and the Instagram object fields
 *   "comments" and "messages". Each Page must also be subscribed to the app
 *   (Graph: POST /{page-id}/subscribed_apps) — SocialsHub now does
 *   that automatically on Page connect/reconnect, with an "Enable
 *   comment webhooks" button on Dashboard → Accounts for Pages
 *   connected earlier (see src/lib/meta-webhooks.ts).
 *
 * GET answers Meta's hub challenge. POST verifies the
 * X-Hub-Signature-256 HMAC with META_APP_SECRET, stores the raw
 * delivery, then best-effort upserts comment events matched to a
 * connected account by Page/IG id. After a valid signature we always
 * return 200 so Meta does not retry/disable the subscription because
 * of a processing hiccup — the stored event can be replayed.
 */

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");
  const expected = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim();

  if (mode === "subscribe" && expected && token === expected && challenge) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }
  return NextResponse.json({ error: "Verification failed." }, { status: 403 });
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-hub-signature-256");
  const appSecret = process.env.META_APP_SECRET?.trim();

  if (!verifyWebhookSignature(rawBody, signature, appSecret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 403 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    // Signature was valid but body is not JSON — acknowledge so Meta
    // does not retry a delivery we can never process.
    return NextResponse.json({ received: true });
  }

  let eventId: string | null = null;
  try {
    const event = await prisma.webhookEvent.create({
      data: {
        provider: "meta",
        eventType: webhookEventType(payload),
        payload: payload as object,
      },
      select: { id: true },
    });
    eventId = event.id;

    for (const commentEvent of parseWebhookPayload(payload)) {
      const account = await prisma.socialAccount.findFirst({
        where: {
          platform: commentEvent.provider,
          externalId: commentEvent.accountExternalId,
          status: "connected",
        },
        select: { id: true, workspaceId: true, clientId: true },
      });
      if (!account) continue; // not a connected account — ignore
      await upsertNormalizedComment(account, commentEvent.comment);
    }

    // Messenger + Instagram DM events (entry.messaging). Account is
    // matched by Page id (messenger) / IG id (instagram); echoes are
    // stored outbound and dedupe by mid against our own sends.
    for (const messageEvent of parseMessagingWebhookPayload(payload)) {
      const account = await prisma.socialAccount.findFirst({
        where: {
          platform:
            messageEvent.platform === "instagram" ? "instagram" : "facebook",
          externalId: messageEvent.accountExternalId,
          status: "connected",
        },
        select: { id: true, workspaceId: true, clientId: true },
      });
      if (!account) continue;
      await upsertNormalizedMessage(account, messageEvent.message);
    }

    await prisma.webhookEvent.update({
      where: { id: eventId },
      data: { processedAt: new Date() },
    });
  } catch (error) {
    console.warn(
      "[webhook] Meta delivery stored but processing failed:",
      error instanceof Error ? error.message : error,
      eventId ? `(event ${eventId})` : "",
    );
  }

  return NextResponse.json({ received: true });
}
