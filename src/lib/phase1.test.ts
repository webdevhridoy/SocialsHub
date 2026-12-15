import assert from "node:assert/strict";
import test from "node:test";
import { applyCaptionTemplate } from "./caption-templates";
import { bestTimeHeatmap, median } from "./analytics";
import {
  formatPublishAlert,
  sendTelegramAlert,
  telegramConfigFromEnv,
  viralMilestone,
} from "./telegram";
import { publishDestination, type PublishingRepo } from "./publishing";

test("caption template fills placeholders, leaves unknown", () => {
  const out = applyCaptionTemplate(
    "আসসালামু আলাইকুম {client}! অর্ডার: {website} WhatsApp {whatsapp} {unknown}",
    { clientName: "Krishi Bazar", website: "https://krishibazar.si", whatsapp: null },
  );
  assert.match(out, /Krishi Bazar/);
  assert.match(out, /krishibazar\.si/);
  assert.match(out, /\{unknown\}/);
});

test("median resists viral outlier in best-time", () => {
  assert.equal(median([1, 2, 1000]), 2);
  const at = (day: number, hour: number) =>
    new Date(Date.UTC(2026, 11, day, hour - 6)); // Asia/Dhaka = UTC+6
  const posts = [
    // Monday 19:00 Dhaka: one viral + two weak -> median 2
    { publishedAt: at(14, 19), engagement: 1000 },
    { publishedAt: at(7, 19), engagement: 2 },
    { publishedAt: new Date(Date.UTC(2026, 10, 30, 13)), engagement: 1 },
    // Tuesday 11:00 Dhaka: consistently decent -> median 50
    { publishedAt: at(15, 11), engagement: 50 },
    { publishedAt: at(8, 11), engagement: 40 },
    { publishedAt: at(1, 11), engagement: 60 },
  ];
  const heat = bestTimeHeatmap(posts, "Asia/Dhaka");
  assert.equal(heat.sampleSize, 6);
  assert.equal(heat.topSlots[0].medianEngagement, 50);
  assert.equal(heat.topSlots[0].confidence, "medium");
});

test("telegram inert without env, formats alerts, viral milestone", async () => {
  assert.equal(telegramConfigFromEnv({}), null);
  const skipped = await sendTelegramAlert("hi", { config: null });
  assert.equal(skipped.skipped, true);
  assert.match(
    formatPublishAlert({
      ok: true,
      clientName: "Krishi Bazar",
      platform: "facebook",
      title: "Langol",
      externalUrl: "https://facebook.com/x",
    }),
    /published/,
  );
  assert.equal(viralMilestone(600, 100), 500);
  assert.equal(viralMilestone(600, 300), null); // <3x median
});

test("telegram 429 waits retry_after then succeeds", async () => {
  let calls = 0;
  const sleeps: number[] = [];
  const fetchFn = (async () => {
    calls++;
    if (calls === 1) {
      return new Response(
        JSON.stringify({ ok: false, parameters: { retry_after: 1 } }),
        { status: 429 },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;
  const result = await sendTelegramAlert("hello", {
    config: { botToken: "test-token", chatId: "123" },
    fetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(result.ok, true);
  assert.equal(calls, 2);
  assert.ok(sleeps.some((ms) => ms >= 1000));
});

function fakeRepo(firstCommentStatus: string | null = null) {
  const state = {
    status: "scheduled" as string,
    firstCommentStatus,
    logs: [] as string[],
  };
  const repo: PublishingRepo = {
    async getDestination() {
      return {
        id: "dest1",
        postId: "post1",
        caption: "caption",
        status: state.status as never,
        attempts: 0,
        externalPostId: null,
        externalUrl: null,
        postStatus: "scheduled",
        scheduledAt: new Date(Date.now() - 1000),
        postTitle: "Langol",
        clientName: "Krishi Bazar",
        firstComment: "অর্ডার করতে ইনবক্স করুন",
        firstCommentStatus: state.firstCommentStatus,
        account: {
          platform: "facebook",
          externalId: "page1",
          status: "connected",
          accessTokenEncrypted: "enc",
        },
        media: [],
      };
    },
    async claimDestination() {
      state.status = "publishing";
      return true;
    },
    async markPublished() {
      state.status = "published";
    },
    async markAttemptFailed() {},
    async claimFirstComment() {
      if (state.firstCommentStatus === "posted") return false;
      state.firstCommentStatus = "posting";
      return true;
    },
    async markFirstComment(_id, status) {
      state.firstCommentStatus = status;
    },
    async listDestinationStatuses() {
      return ["published"];
    },
    async updatePostStatus() {},
    async log(entry) {
      state.logs.push(`${entry.type}:${entry.status}`);
    },
  };
  return { repo, state };
}

test("publish posts first comment once, notify called", async () => {
  const { repo, state } = fakeRepo();
  let comments = 0;
  let notices = 0;
  const outcome = await publishDestination("dest1", {
    repo,
    decrypt: () => "token",
    provider: {
      async publish() {
        return { externalPostId: "page1_123", externalUrl: "https://fb/x" };
      },
    },
    postFirstComment: async () => {
      comments++;
      return { ok: true, providerReplyId: "c1" };
    },
    notify: async () => {
      notices++;
    },
  });
  assert.equal(outcome.outcome, "published");
  assert.equal(comments, 1);
  assert.equal(notices, 1);
  assert.equal(state.firstCommentStatus, "posted");
  assert.ok(state.logs.includes("first_comment:posted"));
});

test("first comment failure never fails publish", async () => {
  const { repo, state } = fakeRepo();
  const outcome = await publishDestination("dest1", {
    repo,
    decrypt: () => "token",
    provider: {
      async publish() {
        return { externalPostId: "page1_123", externalUrl: null };
      },
    },
    postFirstComment: async () => ({ ok: false, error: "no permission" }),
    notify: async () => undefined,
  });
  assert.equal(outcome.outcome, "published");
  assert.equal(state.firstCommentStatus, "failed");
});
