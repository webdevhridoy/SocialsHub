import assert from "node:assert/strict";
import { test } from "node:test";
import { subscribePageToCommentWebhooks } from "./meta-webhooks";

function mockFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): typeof fetch {
  return ((url: string | URL | Request, init?: RequestInit) =>
    handler(String(url), init)) as typeof fetch;
}

test("subscribePageToCommentWebhooks posts subscribed_fields=feed,messages,messaging_postbacks with the Page token", async () => {
  let seenUrl = "";
  let seenBody = "";
  const result = await subscribePageToCommentWebhooks(
    "123456789",
    "page-token-abc",
    mockFetch(async (url, init) => {
      seenUrl = url;
      seenBody = String(init?.body ?? "");
      assert.equal(init?.method, "POST");
      return Response.json({ success: true });
    }),
  );
  assert.deepEqual(result, { ok: true });
  assert.equal(
    seenUrl,
    "https://graph.facebook.com/v21.0/123456789/subscribed_apps",
  );
  const params = new URLSearchParams(seenBody);
  assert.equal(params.get("subscribed_fields"), "feed,messages,messaging_postbacks");
  assert.equal(params.get("access_token"), "page-token-abc");
});

test("subscribePageToCommentWebhooks surfaces Graph errors without the token", async () => {
  const result = await subscribePageToCommentWebhooks(
    "123456789",
    "page-token-abc",
    mockFetch(async () =>
      Response.json(
        {
          error: {
            message: "(#200) Requires pages_manage_metadata permission",
            code: 200,
          },
        },
        { status: 403 },
      ),
    ),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.error, /pages_manage_metadata/);
    assert.doesNotMatch(result.error, /page-token-abc/);
  }
});

test("subscribePageToCommentWebhooks treats success:false as failure", async () => {
  const result = await subscribePageToCommentWebhooks(
    "123456789",
    "page-token-abc",
    mockFetch(async () => Response.json({ success: false })),
  );
  assert.equal(result.ok, false);
});

test("subscribePageToCommentWebhooks handles network failure", async () => {
  const result = await subscribePageToCommentWebhooks(
    "123456789",
    "page-token-abc",
    mockFetch(async () => {
      throw new Error("socket hang up");
    }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /Could not reach Meta/);
});

test("subscribePageToCommentWebhooks refuses missing token/page without calling Meta", async () => {
  let calls = 0;
  const counting = mockFetch(async () => {
    calls += 1;
    return Response.json({ success: true });
  });
  for (const [pageId, token] of [
    ["123456789", null],
    ["123456789", undefined],
    ["123456789", "  "],
    ["", "page-token-abc"],
  ] as const) {
    const result = await subscribePageToCommentWebhooks(pageId, token, counting);
    assert.equal(result.ok, false);
  }
  assert.equal(calls, 0);
});
