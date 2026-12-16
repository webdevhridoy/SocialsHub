/**
 * Subscribe a Facebook Page to this app's webhooks.
 *
 * Receiving comment webhooks takes TWO subscriptions in Meta's model:
 * 1. App-level: the `page` object's `feed` field (and the `instagram`
 *    object's `comments` field) enabled in the Meta app dashboard.
 * 2. Per-Page: POST /{page-id}/subscribed_apps with the Page access
 *    token and subscribed_fields=feed,messages,messaging_postbacks
 * (needs pages_manage_metadata,
 *    already requested at connect). Without this call Meta never
 *    delivers that Page's events, even after App Review/publish.
 *
 * This module does step 2. It is deliberately free of `server-only`
 * and DB imports so it can be unit-tested with a mock fetch; callers
 * decrypt the Page token server-side and pass it in. The token is
 * only sent to Meta in the POST body — never logged or returned.
 *
 * Instagram: there is no equivalent per-account call we can make with
 * the stored (linked Page) token, so Instagram accounts are not
 * subscribed here. IG comment + DM delivery relies on the app-level
 * Instagram `comments` and `messages` field subscriptions in the
 * Meta app dashboard.
 */

// Keep in sync with META_GRAPH_VERSION in src/lib/providers/meta.ts
// (that module is server-only, so tests cannot import it).
const GRAPH_BASE = "https://graph.facebook.com/v21.0";

export type PageWebhookSubscriptionResult =
  | { ok: true }
  | { ok: false; error: string };

type FetchImpl = typeof fetch;

export async function subscribePageToCommentWebhooks(
  pageId: string,
  pageAccessToken: string | null | undefined,
  fetchImpl: FetchImpl = fetch,
): Promise<PageWebhookSubscriptionResult> {
  if (!pageId?.trim()) {
    return { ok: false, error: "Missing Facebook Page id." };
  }
  if (!pageAccessToken?.trim()) {
    return {
      ok: false,
      error: "No Page access token stored — reconnect the Page first.",
    };
  }

  let response: Response;
  try {
    response = await fetchImpl(
      `${GRAPH_BASE}/${encodeURIComponent(pageId.trim())}/subscribed_apps`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          subscribed_fields: "feed,messages,messaging_postbacks",
          access_token: pageAccessToken,
        }).toString(),
        cache: "no-store",
      },
    );
  } catch {
    return {
      ok: false,
      error: "Could not reach Meta Graph API. Please try again.",
    };
  }

  const body = (await response.json().catch(() => ({}))) as {
    success?: boolean;
    error?: { message?: string; code?: number };
  };
  if (!response.ok || body.error || body.success !== true) {
    // Only Meta's message/code — never the token or request params.
    return {
      ok: false,
      error:
        body.error?.message ??
        `Meta Graph API error (HTTP ${response.status}).`,
    };
  }
  return { ok: true };
}
