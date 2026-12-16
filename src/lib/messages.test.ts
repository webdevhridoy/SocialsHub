import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSendMessageParams,
  normalizeGraphConversation,
  parseMessagingWebhookPayload,
  replyWindowState,
} from "./messages";

test("parses Messenger inbound webhook message", () => {
  const events = parseMessagingWebhookPayload({
    object: "page",
    entry: [
      {
        id: "page1",
        time: 1700000000,
        messaging: [
          {
            sender: { id: "psid1" },
            recipient: { id: "page1" },
            timestamp: 1700000001000,
            message: { mid: "m_1", text: "দাম কত?" },
          },
        ],
      },
    ],
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].platform, "messenger");
  assert.equal(events[0].accountExternalId, "page1");
  assert.equal(events[0].message.direction, "inbound");
  assert.equal(events[0].message.participantId, "psid1");
  assert.equal(events[0].message.providerMessageId, "m_1");
  assert.equal(events[0].message.isEcho, false);
});

test("echo is outbound with recipient as participant", () => {
  const events = parseMessagingWebhookPayload({
    object: "instagram",
    entry: [
      {
        id: "ig1",
        messaging: [
          {
            sender: { id: "ig1" },
            recipient: { id: "igsid1" },
            timestamp: 1700000001000,
            message: { mid: "m_2", text: "ধন্যবাদ", is_echo: true },
          },
        ],
      },
    ],
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].platform, "instagram");
  assert.equal(events[0].message.direction, "outbound");
  assert.equal(events[0].message.participantId, "igsid1");
  assert.equal(events[0].message.isEcho, true);
});

test("postback becomes inbound; delivery/read ignored; no-mid ignored", () => {
  const events = parseMessagingWebhookPayload({
    object: "page",
    entry: [
      {
        id: "page1",
        messaging: [
          {
            sender: { id: "psid1" },
            recipient: { id: "page1" },
            timestamp: 1700000001000,
            postback: { title: "Get Started", payload: "GET_STARTED" },
          },
          {
            sender: { id: "psid1" },
            recipient: { id: "page1" },
            delivery: { mids: ["m_1"] },
          },
          {
            sender: { id: "psid1" },
            recipient: { id: "page1" },
            read: { watermark: 1 },
          },
          {
            sender: { id: "psid1" },
            recipient: { id: "page1" },
            message: { text: "no mid" },
          },
        ],
      },
    ],
  });
  assert.equal(events.length, 1);
  assert.match(events[0].message.text, /Get Started/);
  assert.equal(events[0].eventType, "page/messaging_postbacks");
});

test("comment webhook payload yields no message events", () => {
  assert.deepEqual(
    parseMessagingWebhookPayload({
      object: "page",
      entry: [{ id: "page1", changes: [{ field: "feed", value: {} }] }],
    }),
    [],
  );
});

test("normalizes Graph conversation with direction + participant", () => {
  const conv = normalizeGraphConversation(
    {
      id: "t_123",
      updated_time: "2026-12-16T10:00:00+0000",
      unread_count: 2,
      participants: {
        data: [
          { id: "page1", name: "Krishi Bazar" },
          { id: "psid1", name: "Rahim" },
        ],
      },
      messages: {
        data: [
          {
            id: "m_2",
            message: "জি, আছে",
            from: { id: "page1", name: "Krishi Bazar" },
            created_time: "2026-12-16T10:00:00+0000",
          },
          {
            id: "m_1",
            message: "আছে?",
            from: { id: "psid1", name: "Rahim" },
            created_time: "2026-12-16T09:00:00+0000",
          },
        ],
      },
    },
    "messenger",
    ["page1"],
  );
  assert.ok(conv);
  assert.equal(conv.participantId, "psid1");
  assert.equal(conv.participantName, "Rahim");
  assert.equal(conv.unreadCount, 2);
  assert.equal(conv.messages[0].direction, "outbound");
  assert.equal(conv.messages[1].direction, "inbound");
});

test("24h window guard: open, closed, and never-messaged", () => {
  const now = new Date("2026-12-16T12:00:00Z");
  assert.equal(
    replyWindowState(new Date("2026-12-16T11:00:00Z"), now).open,
    true,
  );
  const closed = replyWindowState(new Date("2026-12-15T11:00:00Z"), now);
  assert.equal(closed.open, false);
  assert.match(closed.error!, /24-hour reply window closed/);
  assert.equal(replyWindowState(null, now).open, false);
});

test("send params use RESPONSE messaging_type and recipient id", () => {
  const params = buildSendMessageParams("psid1", "hello");
  assert.equal(params.messaging_type, "RESPONSE");
  assert.deepEqual(JSON.parse(params.recipient), { id: "psid1" });
  assert.deepEqual(JSON.parse(params.message), { text: "hello" });
});
