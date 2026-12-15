/**
 * Self-test for the publishing core (M4) — no DB/Redis/Meta needed.
 * Run: npx tsx scripts/test-publishing.ts
 *
 * Proves: exactly-once (second call is a no-op), retryable failures
 * increment attempts and rethrow until max attempts then mark failed,
 * success marks published + post rollup, partial success rollup.
 */
import {
  publishDestination,
  type DestinationRecord,
  type JobLogEntry,
  type PublishingRepo,
} from "../src/lib/publishing";
import {
  PublishError,
  type PublishProvider,
  type PublishResult,
} from "../src/lib/providers/types";
import type {
  PostDestinationStatus,
  PostStatus,
} from "@prisma/client";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`ASSERT FAILED: ${message}`);
}

interface FakeDestination extends DestinationRecord {
  error: string | null;
}

class FakeRepo implements PublishingRepo {
  destinations = new Map<string, FakeDestination>();
  postStatuses = new Map<string, PostStatus>();
  logs: JobLogEntry[] = [];

  add(destination: FakeDestination) {
    this.destinations.set(destination.id, destination);
    this.postStatuses.set(destination.postId, destination.postStatus);
  }

  async getDestination(id: string) {
    const found = this.destinations.get(id);
    return found ? { ...found, account: { ...found.account } } : null;
  }

  async claimDestination(id: string) {
    const dest = this.destinations.get(id);
    if (!dest) return false;
    const postStatus = this.postStatuses.get(dest.postId);
    if (
      !["scheduled", "pending"].includes(dest.status) ||
      !["scheduled", "publishing"].includes(postStatus ?? "")
    ) {
      return false;
    }
    dest.status = "publishing";
    dest.attempts += 1;
    dest.error = null;
    if (postStatus === "scheduled") {
      this.postStatuses.set(dest.postId, "publishing");
    }
    return true;
  }

  async markPublished(id: string, result: PublishResult) {
    const dest = this.destinations.get(id)!;
    dest.status = "published";
    dest.externalPostId = result.externalPostId;
    dest.externalUrl = result.externalUrl;
    dest.error = null;
  }

  async markAttemptFailed(id: string, error: string, final: boolean) {
    const dest = this.destinations.get(id)!;
    dest.status = final ? "failed" : "scheduled";
    dest.error = error;
  }

  async claimFirstComment(id: string) {
    const dest = this.destinations.get(id)!;
    if (dest.firstCommentStatus === "posted") return false;
    dest.firstCommentStatus = "posting";
    return true;
  }

  async markFirstComment(id: string, status: "posted" | "failed") {
    this.destinations.get(id)!.firstCommentStatus = status;
  }

  async listDestinationStatuses(
    postId: string,
  ): Promise<PostDestinationStatus[]> {
    return [...this.destinations.values()]
      .filter((d) => d.postId === postId)
      .map((d) => d.status);
  }

  async updatePostStatus(postId: string, status: PostStatus) {
    this.postStatuses.set(postId, status);
  }

  async log(entry: JobLogEntry) {
    this.logs.push(entry);
  }
}

function makeDestination(
  overrides: Partial<FakeDestination> = {},
): FakeDestination {
  return {
    id: "dest_1",
    postId: "post_1",
    caption: "আসসালামু আলাইকুম",
    status: "scheduled",
    attempts: 0,
    externalPostId: null,
    externalUrl: null,
    error: null,
    postStatus: "scheduled",
    scheduledAt: new Date(Date.now() - 60_000),
    postTitle: "Test post",
    clientName: "Test Client",
    firstComment: null,
    firstCommentStatus: null,
    account: {
      platform: "facebook",
      externalId: "page_1",
      status: "connected",
      accessTokenEncrypted: "encrypted",
    },
    media: [],
    ...overrides,
  };
}

const decrypt = () => "fake-token";

async function testExactlyOnce() {
  const repo = new FakeRepo();
  repo.add(makeDestination());
  let calls = 0;
  const provider: PublishProvider = {
    async publish() {
      calls++;
      return {
        externalPostId: "fb_123",
        externalUrl: "https://www.facebook.com/fb_123",
      };
    },
  };

  const first = await publishDestination("dest_1", { repo, provider, decrypt });
  assert(first.outcome === "published", "first call publishes");
  const second = await publishDestination("dest_1", { repo, provider, decrypt });
  assert(second.outcome === "already_published", "second call is a no-op");
  assert(calls === 1, `provider called exactly once (got ${calls})`);
  assert(repo.destinations.get("dest_1")!.status === "published", "destination published");
  assert(repo.postStatuses.get("post_1") === "published", "post rollup published");
  assert(repo.logs.some((l) => l.status === "published"), "JobLog written");
  console.log("PASS exactly-once + success rollup");
}

async function testRetryThenSuccess() {
  const repo = new FakeRepo();
  repo.add(makeDestination());
  let calls = 0;
  const provider: PublishProvider = {
    async publish() {
      calls++;
      if (calls < 3) throw new PublishError("meta_2", "temporary failure");
      return { externalPostId: "fb_456", externalUrl: null };
    },
  };

  for (let i = 1; i <= 2; i++) {
    let threw = false;
    try {
      await publishDestination("dest_1", { repo, provider, decrypt });
    } catch {
      threw = true; // rethrown for BullMQ retry
    }
    assert(threw, `attempt ${i} rethrows for retry`);
    const dest = repo.destinations.get("dest_1")!;
    assert(dest.attempts === i, `attempts incremented to ${i}`);
    assert(dest.status === "scheduled", "back to scheduled for retry");
    assert(dest.error === "temporary failure", "error recorded");
  }
  const third = await publishDestination("dest_1", { repo, provider, decrypt });
  assert(third.outcome === "published", "third attempt succeeds");
  assert(repo.destinations.get("dest_1")!.attempts === 3, "3 attempts total");
  console.log("PASS retryable failure increments attempts, rethrows, then succeeds");
}

async function testMaxAttemptsThenFailed() {
  const repo = new FakeRepo();
  repo.add(makeDestination());
  const provider: PublishProvider = {
    async publish() {
      throw new PublishError("meta_2", "always fails");
    },
  };

  for (let i = 1; i <= 4; i++) {
    let threw = false;
    try {
      await publishDestination("dest_1", { repo, provider, decrypt });
    } catch {
      threw = true;
    }
    assert(threw, `attempt ${i} rethrows`);
  }
  const fifth = await publishDestination("dest_1", { repo, provider, decrypt });
  assert(fifth.outcome === "failed", "5th attempt marks failed, no throw");
  const dest = repo.destinations.get("dest_1")!;
  assert(dest.status === "failed" && dest.attempts === 5, "failed after 5 attempts");
  assert(repo.postStatuses.get("post_1") === "failed", "post rollup failed");
  console.log("PASS max attempts then failed + rollup");
}

async function testPartialSuccessAndNonRetryable() {
  const repo = new FakeRepo();
  repo.add(makeDestination({ id: "dest_fb" }));
  repo.add(
    makeDestination({
      id: "dest_ig",
      account: {
        platform: "instagram",
        externalId: "ig_1",
        status: "connected",
        accessTokenEncrypted: "encrypted",
      },
      media: [{ url: "/uploads/local.jpg", type: "image" }],
    }),
  );
  const provider: PublishProvider = {
    async publish(request) {
      if (request.platform === "instagram") {
        throw new PublishError("media_not_public", "not public", false);
      }
      return { externalPostId: "fb_789", externalUrl: null };
    },
  };

  const ig = await publishDestination("dest_ig", { repo, provider, decrypt });
  assert(ig.outcome === "failed", "non-retryable fails immediately");
  assert(repo.destinations.get("dest_ig")!.attempts === 1, "no retries burned");
  const fb = await publishDestination("dest_fb", { repo, provider, decrypt });
  assert(fb.outcome === "published", "FB still publishes");
  assert(
    repo.postStatuses.get("post_1") === "published",
    "partial success rolls up to published",
  );
  assert(repo.logs.some((l) => l.status === "partial"), "partial JobLog written");
  console.log("PASS non-retryable + partial success rollup");
}

async function testStaleJobDoesNotPublishDraft() {
  const repo = new FakeRepo();
  repo.add(makeDestination({ postStatus: "draft", status: "pending" }));
  repo.postStatuses.set("post_1", "draft");
  let calls = 0;
  const provider: PublishProvider = {
    async publish() {
      calls++;
      return { externalPostId: "x", externalUrl: null };
    },
  };
  const result = await publishDestination("dest_1", { repo, provider, decrypt });
  assert(result.outcome === "skipped", "draft post skipped");
  assert(calls === 0, "provider never called for draft");
  console.log("PASS stale job cannot publish a draft");
}

async function main() {
  await testExactlyOnce();
  await testRetryThenSuccess();
  await testMaxAttemptsThenFailed();
  await testPartialSuccessAndNonRetryable();
  await testStaleJobDoesNotPublishDraft();
  console.log("\nAll publishing tests passed.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
