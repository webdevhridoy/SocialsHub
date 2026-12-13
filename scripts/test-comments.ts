/**
 * Comment logic tests (M6). Run: npx tsx scripts/test-comments.ts
 * No DB/Graph needed — pure functions from src/lib/comments.ts.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  detectLead,
  normalizeFacebookComment,
  normalizeInstagramComment,
  parseWebhookPayload,
  verifyWebhookSignature,
  webhookEventType,
} from "../src/lib/comments";

// detectLead: Bangla, English, Banglish; no false positives on substrings
assert.equal(detectLead("ভাই দাম কত?").isLead, true);
assert.equal(detectLead("ডেমো দেখতে চাই").isLead, true);
assert.equal(detectLead("অর্ডার করতে চাই").isLead, true);
assert.equal(detectLead("কিনতে চাই, ইনবক্স করুন").isLead, true);
assert.equal(detectLead("Price please").isLead, true);
assert.equal(detectLead("vai dam koto?").isLead, true);
assert.equal(detectLead("demo dekhte chai, whatsapp number den").isLead, true);
assert.equal(detectLead("Is it available? I want to order").isLead, true);
assert.equal(detectLead("খুব সুন্দর পোস্ট, ধন্যবাদ!").isLead, false);
assert.equal(detectLead("priceless moment, orderly queue").isLead, false);
assert.ok(detectLead("দাম কত").reason?.includes("দাম"));
console.log("ok detectLead (Bangla/English/Banglish)");

// Facebook Graph comment normalization
const fb = normalizeFacebookComment(
  {
    id: "123_456",
    message: "দাম কত ভাই?",
    from: { id: "999", name: "Karim Uddin" },
    created_time: "2026-12-13T10:00:00+0000",
    permalink_url: "https://www.facebook.com/123/posts/456?comment_id=456",
    parent: { id: "123_400" },
  },
  "123_400post",
);
assert.ok(fb);
assert.equal(fb.provider, "facebook");
assert.equal(fb.providerCommentId, "123_456");
assert.equal(fb.providerPostId, "123_400post");
assert.equal(fb.parentProviderId, "123_400");
assert.equal(fb.authorName, "Karim Uddin");
assert.equal(fb.authorId, "999");
assert.equal(fb.isLead, true);
assert.equal(fb.providerCreatedAt.toISOString(), "2026-12-13T10:00:00.000Z");
assert.equal(normalizeFacebookComment({ message: "no id" }, "p"), null);
assert.equal(normalizeFacebookComment(null, "p"), null);
console.log("ok normalizeFacebookComment");

// Instagram Graph comment normalization
const ig = normalizeInstagramComment(
  {
    id: "180001",
    text: "price?",
    username: "farmer.bd",
    timestamp: "2026-12-13T11:30:00+0000",
  },
  "media42",
);
assert.ok(ig);
assert.equal(ig.provider, "instagram");
assert.equal(ig.authorName, "@farmer.bd");
assert.equal(ig.providerPostId, "media42");
assert.equal(ig.permalink, null);
assert.equal(ig.isLead, true);
const igFrom = normalizeInstagramComment(
  { id: "180002", text: "nice", from: { id: "77", username: "shopper" }, media: { id: "m9" } },
  "",
);
assert.equal(igFrom?.authorId, "77");
assert.equal(igFrom?.providerPostId, "m9");
assert.equal(igFrom?.isLead, false);
console.log("ok normalizeInstagramComment");

// Webhook signature: valid, tampered, wrong secret, malformed header
const secret = "test-app-secret";
const body = JSON.stringify({ object: "page", entry: [] });
const signature =
  "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
assert.equal(verifyWebhookSignature(body, signature, secret), true);
assert.equal(verifyWebhookSignature(body + " ", signature, secret), false);
assert.equal(verifyWebhookSignature(body, signature, "other-secret"), false);
assert.equal(verifyWebhookSignature(body, "sha1=abc", secret), false);
assert.equal(verifyWebhookSignature(body, null, secret), false);
assert.equal(verifyWebhookSignature(body, signature, null), false);
assert.equal(verifyWebhookSignature(Buffer.from(body), signature, secret), true);
console.log("ok verifyWebhookSignature");

// Facebook webhook payload: comment add parsed; reaction/post/own skipped
const fbWebhook = {
  object: "page",
  entry: [
    {
      id: "page111",
      time: 1765620000,
      changes: [
        {
          field: "feed",
          value: {
            item: "comment",
            verb: "add",
            comment_id: "page111_222",
            post_id: "page111_200",
            parent_id: "page111_200",
            sender_id: "user555",
            sender_name: "Rahim",
            message: "অর্ডার করতে চাই",
            created_time: 1765620000,
          },
        },
        {
          field: "feed",
          value: { item: "reaction", verb: "add", post_id: "page111_200" },
        },
        {
          field: "feed",
          value: {
            item: "comment",
            verb: "add",
            comment_id: "page111_223",
            post_id: "page111_200",
            sender_id: "page111", // the Page itself — own reply, skip
            message: "ধন্যবাদ!",
          },
        },
        {
          field: "feed",
          value: {
            item: "comment",
            verb: "remove",
            comment_id: "page111_224",
            post_id: "page111_200",
            sender_id: "user556",
          },
        },
      ],
    },
  ],
};
const fbEvents = parseWebhookPayload(fbWebhook);
assert.equal(fbEvents.length, 1);
assert.equal(fbEvents[0].provider, "facebook");
assert.equal(fbEvents[0].accountExternalId, "page111");
assert.equal(fbEvents[0].eventType, "page/feed");
assert.equal(fbEvents[0].comment.providerCommentId, "page111_222");
assert.equal(fbEvents[0].comment.providerPostId, "page111_200");
assert.equal(fbEvents[0].comment.parentProviderId, null); // parent == post
assert.equal(fbEvents[0].comment.authorName, "Rahim");
assert.equal(fbEvents[0].comment.isLead, true);
assert.equal(webhookEventType(fbWebhook), "page/feed");
console.log("ok parseWebhookPayload (facebook)");

// Instagram webhook payload
const igWebhook = {
  object: "instagram",
  entry: [
    {
      id: "ig999",
      time: 1765623600,
      changes: [
        {
          field: "comments",
          value: {
            id: "180777",
            text: "dam koto?",
            from: { id: "user888", username: "buyer.bd" },
            media: { id: "media42" },
          },
        },
        { field: "mentions", value: { media_id: "media42" } },
      ],
    },
  ],
};
const igEvents = parseWebhookPayload(igWebhook);
assert.equal(igEvents.length, 1);
assert.equal(igEvents[0].provider, "instagram");
assert.equal(igEvents[0].accountExternalId, "ig999");
assert.equal(igEvents[0].comment.authorName, "@buyer.bd");
assert.equal(igEvents[0].comment.providerPostId, "media42");
assert.equal(igEvents[0].comment.isLead, true);
assert.equal(webhookEventType(igWebhook), "instagram/comments");
assert.deepEqual(parseWebhookPayload(null), []);
assert.deepEqual(parseWebhookPayload({ object: "page" }), []);
console.log("ok parseWebhookPayload (instagram)");

console.log("\nAll comment tests passed.");
