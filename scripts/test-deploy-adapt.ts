/**
 * Self-test for the Neon+Vercel deployment adaptation — no live
 * Vercel/Neon/DB needed. Run: npx tsx scripts/test-deploy-adapt.ts
 *
 * Proves: storage backend selection (Blob > Supabase > local dev),
 * backend detection for deletes, Blob response validation, cron
 * auth (disabled without secret, Bearer + x-cron-secret, wrong
 * secret rejected), and the cron publish sweep (bounded batch,
 * per-destination retry counting, summary outcomes).
 */
import {
  parseBlobUploadResponse,
  secretsMatch,
  selectStorageBackend,
  storageBackendForUrl,
  verifyCronAuth,
} from "../src/lib/deploy";
import {
  CRON_PUBLISH_BATCH_LIMIT,
  runPublishSweep,
} from "../src/lib/publish-sweep";
import type { PublishOutcome } from "../src/lib/publishing";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`ASSERT FAILED: ${message}`);
}

function testStorageSelection() {
  assert(selectStorageBackend({}) === "local-dev", "no env -> local-dev");
  assert(
    selectStorageBackend({ BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_x" }) ===
      "vercel-blob",
    "blob token -> vercel-blob",
  );
  assert(
    selectStorageBackend({
      SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "key",
    }) === "supabase",
    "supabase pair -> supabase",
  );
  assert(
    selectStorageBackend({
      BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_x",
      SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "key",
    }) === "vercel-blob",
    "both configured -> blob wins",
  );
  assert(
    selectStorageBackend({ SUPABASE_URL: "https://x.supabase.co" }) ===
      "local-dev",
    "supabase URL without key -> local-dev",
  );
  assert(
    selectStorageBackend({ BLOB_READ_WRITE_TOKEN: "   " }) === "local-dev",
    "blank blob token -> local-dev",
  );
  console.log("PASS storage backend selection");
}

function testBackendForUrl() {
  assert(
    storageBackendForUrl(
      "https://abc123.public.blob.vercel-storage.com/ws/client/file.jpg",
      {},
    ) === "vercel-blob",
    "blob URL -> vercel-blob even without token env",
  );
  assert(
    storageBackendForUrl(
      "https://x.supabase.co/storage/v1/object/public/media/ws/file.jpg",
      { BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_x" },
    ) === "supabase",
    "supabase URL -> supabase even when blob is configured",
  );
  assert(
    storageBackendForUrl("/uploads/ws/client/file.jpg", {
      BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_x",
    }) === "local-dev",
    "local path -> local-dev",
  );
  assert(
    storageBackendForUrl(null, { BLOB_READ_WRITE_TOKEN: "x" }) ===
      "vercel-blob",
    "no URL -> selected backend",
  );
  assert(
    storageBackendForUrl("https://example.com/file.jpg", {}) === "local-dev",
    "unknown URL -> selected backend",
  );
  console.log("PASS storage backend for URL");
}

function testBlobResponseParsing() {
  const parsed = parseBlobUploadResponse({
    url: "https://abc.public.blob.vercel-storage.com/ws/file.jpg",
    pathname: "ws/file.jpg",
    contentType: "image/jpeg",
  });
  assert(parsed.url.endsWith("/ws/file.jpg"), "url extracted");
  assert(parsed.pathname === "ws/file.jpg", "pathname extracted");

  for (const bad of [null, {}, { url: "" }, { url: "http://insecure" }, "x"]) {
    let threw = false;
    try {
      parseBlobUploadResponse(bad);
    } catch {
      threw = true;
    }
    assert(threw, `malformed blob response rejected: ${JSON.stringify(bad)}`);
  }
  console.log("PASS blob upload response parsing");
}

function testCronAuth() {
  const secret = "test-cron-secret-0123456789";

  // Disabled when secret unset — even with a header present.
  assert(verifyCronAuth({ secret: undefined }) === "disabled", "no secret");
  assert(verifyCronAuth({ secret: "" }) === "disabled", "empty secret");
  assert(
    verifyCronAuth({ secret: "  ", authorization: "Bearer anything" }) ===
      "disabled",
    "blank secret disabled despite header",
  );

  // Vercel Cron style.
  assert(
    verifyCronAuth({ secret, authorization: `Bearer ${secret}` }) === "ok",
    "bearer ok",
  );
  assert(
    verifyCronAuth({ secret, authorization: `bearer ${secret}` }) === "ok",
    "bearer scheme case-insensitive",
  );
  assert(
    verifyCronAuth({ secret, authorization: "Bearer wrong" }) ===
      "unauthorized",
    "wrong bearer rejected",
  );
  assert(
    verifyCronAuth({ secret, authorization: secret }) === "unauthorized",
    "bare secret without Bearer scheme rejected",
  );
  assert(
    verifyCronAuth({ secret, authorization: "Basic abc" }) === "unauthorized",
    "basic auth rejected",
  );

  // External scheduler style.
  assert(
    verifyCronAuth({ secret, cronSecretHeader: secret }) === "ok",
    "x-cron-secret ok",
  );
  assert(
    verifyCronAuth({ secret, cronSecretHeader: "wrong" }) === "unauthorized",
    "wrong x-cron-secret rejected",
  );
  assert(verifyCronAuth({ secret }) === "unauthorized", "no headers rejected");
  assert(
    verifyCronAuth({ secret, authorization: "Bearer " }) === "unauthorized",
    "empty bearer rejected",
  );

  assert(secretsMatch(secret, secret), "secretsMatch equal");
  assert(!secretsMatch(secret, `${secret}x`), "secretsMatch length differs");
  assert(!secretsMatch("", secret), "secretsMatch empty provided");
  console.log("PASS cron auth");
}

async function testPublishSweep() {
  // Bounded batch: 25 due, default limit processes exactly 20.
  const many = Array.from({ length: 25 }, (_, i) => `dest_${i}`);
  let publishCalls = 0;
  const bounded = await runPublishSweep({
    listDueDestinationIds: async (limit) => many.slice(0, limit),
    publish: async (): Promise<PublishOutcome> => {
      publishCalls++;
      return {
        outcome: "published",
        result: { externalPostId: "x", externalUrl: null },
      };
    },
  });
  assert(bounded.due === CRON_PUBLISH_BATCH_LIMIT, "batch bounded at limit");
  assert(publishCalls === CRON_PUBLISH_BATCH_LIMIT, "publish called per due");
  assert(bounded.published === CRON_PUBLISH_BATCH_LIMIT, "all published");

  // Even if listDue over-returns, the sweep slices to the limit.
  const overReturned = await runPublishSweep({
    limit: 3,
    listDueDestinationIds: async () => many,
    publish: async (): Promise<PublishOutcome> => ({
      outcome: "already_published",
    }),
  });
  assert(overReturned.due === 3, "over-return sliced to limit");
  assert(overReturned.alreadyPublished === 3, "already published counted");

  // Mixed outcomes + retryable throw counted, sweep continues.
  const outcomes: Record<string, () => Promise<PublishOutcome>> = {
    a: async () => ({
      outcome: "published",
      result: { externalPostId: "1", externalUrl: null },
    }),
    b: async () => {
      throw new Error("Meta 500 (retryable)");
    },
    c: async () => ({ outcome: "failed", error: "bad token" }),
    d: async () => ({ outcome: "skipped", reason: "in_progress" }),
    e: async () => ({ outcome: "already_published" }),
  };
  const mixed = await runPublishSweep({
    listDueDestinationIds: async () => Object.keys(outcomes),
    publish: (id) => outcomes[id](),
  });
  assert(mixed.due === 5, "mixed due");
  assert(mixed.published === 1, "mixed published");
  assert(mixed.retrying === 1, "throw counted as retrying, sweep continued");
  assert(mixed.failed === 1, "mixed failed");
  assert(mixed.skipped === 1, "mixed skipped");
  assert(mixed.alreadyPublished === 1, "mixed already published");
  assert(
    mixed.results.map((r) => r.outcome).join(",") ===
      "published,retrying,failed,skipped,already_published",
    "results preserve order/outcomes",
  );

  // Nothing due is a clean no-op.
  const empty = await runPublishSweep({
    listDueDestinationIds: async () => [],
    publish: async (): Promise<PublishOutcome> => {
      throw new Error("must not be called");
    },
  });
  assert(empty.due === 0 && empty.published === 0, "empty sweep no-op");
  console.log("PASS cron publish sweep");
}

async function main() {
  testStorageSelection();
  testBackendForUrl();
  testBlobResponseParsing();
  testCronAuth();
  await testPublishSweep();
  console.log("\nAll deploy-adapt tests passed.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
