import "server-only";
import {
  PublishError,
  type DiscoveredAccount,
  type OAuthToken,
  type PublishMedia,
  type PublishRequest,
  type PublishResult,
  type SocialProvider,
} from "@/lib/providers/types";

/**
 * Meta (Facebook Pages + Instagram Business) provider adapter.
 *
 * Graph API version is pinned here — bump deliberately after checking
 * Meta's changelog: https://developers.facebook.com/docs/graph-api/changelog
 *
 * Token model (documented choice):
 * - Facebook Page rows store the Page access token from /me/accounts.
 *   When derived from a long-lived user token, Page tokens do not expire.
 * - Instagram rows store the same Page access token: Instagram Graph API
 *   publishing/insights calls are made with the Page token of the linked
 *   Page (there is no separate IG token in the Facebook Login flow).
 * - The long-lived user token itself is NOT stored; it is only used during
 *   the connect callback to list Pages. Reconnecting re-runs OAuth.
 */

export const META_GRAPH_VERSION = "v21.0";
const GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
const DIALOG_BASE = `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`;

/**
 * Permissions requested at connect time (master plan §7).
 * M6 added pages_manage_engagement + instagram_manage_comments for the
 * comments inbox; M7 added read_insights + instagram_manage_insights
 * for analytics; M8 added ads_read + ads_management for ads (public
 * SaaS use of ads permissions needs Meta App Review) — accounts
 * connected before each milestone must
 * reconnect once to grant the new scopes (the affected actions fail
 * with a clear permission message until then).
 * pages_read_user_content (read Page comments) and
 * pages_manage_metadata (subscribe Pages to webhooks) were added
 * before the first live connect so no reconnect is needed for them.
 * pages_messaging + instagram_manage_messages power the Messages
 * inbox (Messenger + IG DM sync/send/webhooks) — accounts connected
 * before them must reconnect once; the Meta app also needs the
 * messaging webhook fields subscribed. business_management lets discovery also list Pages owned by a
 * business portfolio (owned_pages/client_pages) — /me/accounts alone
 * misses those (found live 2026-12-14: a business-owned Page granted
 * in OAuth never appeared in the picker). Accounts connected before
 * this scope must reconnect once to grant it.
 */
export const META_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_read_user_content",
  "pages_manage_posts",
  "pages_manage_engagement",
  "pages_manage_metadata",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_comments",
  "pages_messaging",
  "instagram_manage_messages",
  "read_insights",
  "instagram_manage_insights",
  "ads_read",
  "ads_management",
  "business_management",
] as const;

export class MetaApiError extends Error {
  readonly code: number | null;
  constructor(message: string, code: number | null) {
    super(message);
    this.name = "MetaApiError";
    this.code = code;
  }
}

function env(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

export function isMetaConfigured(): boolean {
  return Boolean(env("META_APP_ID") && env("META_APP_SECRET") && env("META_REDIRECT_URI"));
}

/** Presence only — never returns or logs the values. */
export function metaConfigStatus(): Record<
  "META_APP_ID" | "META_APP_SECRET" | "META_REDIRECT_URI",
  boolean
> {
  return {
    META_APP_ID: Boolean(env("META_APP_ID")),
    META_APP_SECRET: Boolean(env("META_APP_SECRET")),
    META_REDIRECT_URI: Boolean(env("META_REDIRECT_URI")),
  };
}

function requireConfig() {
  const appId = env("META_APP_ID");
  const appSecret = env("META_APP_SECRET");
  const redirectUri = env("META_REDIRECT_URI");
  if (!appId || !appSecret || !redirectUri) {
    throw new MetaApiError(
      "Meta is not configured. Set META_APP_ID, META_APP_SECRET and META_REDIRECT_URI.",
      null,
    );
  }
  return { appId, appSecret, redirectUri };
}

interface GraphErrorBody {
  error?: { message?: string; code?: number };
}

async function graphGet<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${GRAPH_BASE}${path}`);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store" });
  } catch {
    throw new MetaApiError("Could not reach Meta Graph API. Please try again.", null);
  }
  const body = (await response.json().catch(() => ({}))) as T & GraphErrorBody;
  if (!response.ok || body.error) {
    // Never include tokens/params in the error — only Meta's message + code.
    throw new MetaApiError(
      body.error?.message ?? `Meta Graph API error (HTTP ${response.status}).`,
      body.error?.code ?? null,
    );
  }
  return body;
}

interface TokenResponse {
  access_token: string;
  expires_in?: number;
}

interface PagesResponse {
  data?: Array<{
    id: string;
    name: string;
    access_token?: string;
    instagram_business_account?: {
      id: string;
      username?: string;
      profile_picture_url?: string;
    };
  }>;
  paging?: { next?: string };
}

interface BusinessesResponse {
  data?: Array<{ id: string; name?: string }>;
  paging?: { next?: string };
}

type GraphPage = NonNullable<PagesResponse["data"]>[number];

const PAGE_FIELDS =
  "id,name,access_token,instagram_business_account{id,username,profile_picture_url}";

/** Follow paging.next for a Graph edge, collecting every item. */
async function graphGetAll<T>(
  path: string,
  params: Record<string, string>,
): Promise<T[]> {
  const items: T[] = [];
  let nextPath: string | null = path;
  let nextParams = params;
  while (nextPath) {
    const page: { data?: T[]; paging?: { next?: string } } =
      await graphGet<{ data?: T[]; paging?: { next?: string } }>(
      nextPath,
      nextParams,
    );
    items.push(...(page.data ?? []));
    const next = page.paging?.next;
    if (!next) break;
    const nextUrl = new URL(next);
    nextPath = nextUrl.pathname.replace(`/${META_GRAPH_VERSION}`, "");
    nextParams = Object.fromEntries(nextUrl.searchParams.entries());
  }
  return items;
}

export const metaProvider: SocialProvider = {
  id: "meta",

  isConfigured: isMetaConfigured,

  getAuthUrl(state: string): string {
    const { appId, redirectUri } = requireConfig();
    const url = new URL(DIALOG_BASE);
    url.searchParams.set("client_id", appId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("scope", META_SCOPES.join(","));
    url.searchParams.set("response_type", "code");
    return url.toString();
  },

  async exchangeCode(code: string): Promise<OAuthToken> {
    const { appId, appSecret, redirectUri } = requireConfig();
    const body = await graphGet<TokenResponse>("/oauth/access_token", {
      client_id: appId,
      client_secret: appSecret,
      redirect_uri: redirectUri,
      code,
    });
    return { accessToken: body.access_token, expiresIn: body.expires_in ?? null };
  },

  async getLongLivedToken(shortLivedToken: string): Promise<OAuthToken> {
    const { appId, appSecret } = requireConfig();
    const body = await graphGet<TokenResponse>("/oauth/access_token", {
      grant_type: "fb_exchange_token",
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortLivedToken,
    });
    return { accessToken: body.access_token, expiresIn: body.expires_in ?? null };
  },

  async listAccounts(userToken: OAuthToken): Promise<DiscoveredAccount[]> {
    const accounts: DiscoveredAccount[] = [];
    const seen = new Set<string>();
    // Page tokens derived from a long-lived user token do not expire;
    // if Meta ever reports a user-token expiry we surface it as a hint.
    const tokenExpiresAt =
      userToken.expiresIn && userToken.expiresIn > 0
        ? new Date(Date.now() + userToken.expiresIn * 1000)
        : null;
    const capabilities = {
      publishPosts: true,
      publishReels: true,
      readEngagement: true,
      comments: true, // M6 pages_manage_engagement
      messages: true, // pages_messaging / instagram_manage_messages
      insights: true, // M7 read_insights / instagram_manage_insights
      ads: true, // M8 ads_read / ads_management
    };

    const addPage = (fbPage: GraphPage) => {
      if (!fbPage.access_token) return; // no Page token => cannot manage it
      const pageKey = `facebook:${fbPage.id}`;
      if (!seen.has(pageKey)) {
        seen.add(pageKey);
        accounts.push({
          platform: "facebook",
          externalId: fbPage.id,
          name: fbPage.name,
          username: null,
          profileUrl: `https://www.facebook.com/${fbPage.id}`,
          accessToken: fbPage.access_token,
          tokenExpiresAt,
          scopes: [...META_SCOPES],
          capabilities,
        });
      }
      const ig = fbPage.instagram_business_account;
      if (ig && !seen.has(`instagram:${ig.id}`)) {
        seen.add(`instagram:${ig.id}`);
        accounts.push({
          platform: "instagram",
          externalId: ig.id,
          name: ig.username ? `@${ig.username}` : fbPage.name,
          username: ig.username ?? null,
          profileUrl: ig.username
            ? `https://www.instagram.com/${ig.username}`
            : null,
          // IG Graph API calls use the linked Page's token (see header).
          accessToken: fbPage.access_token,
          tokenExpiresAt,
          scopes: [...META_SCOPES],
          capabilities,
        });
      }
    };

    // Business-owned Pages sometimes come back without a Page token on
    // the edge; fetching the Page node directly with the user token
    // returns one when the user has Page tasks. Best-effort only.
    const addPageWithTokenFallback = async (fbPage: GraphPage) => {
      if (fbPage.access_token || seen.has(`facebook:${fbPage.id}`)) {
        addPage(fbPage);
        return;
      }
      try {
        const full = await graphGet<GraphPage>(`/${fbPage.id}`, {
          fields: PAGE_FIELDS,
          access_token: userToken.accessToken,
        });
        addPage({ ...fbPage, ...full });
      } catch {
        // No token obtainable — skip this Page, keep discovering others.
      }
    };

    // 1) Pages the user manages personally.
    const personalPages = await graphGetAll<GraphPage>("/me/accounts", {
      fields: PAGE_FIELDS,
      limit: "100",
      access_token: userToken.accessToken,
    });
    for (const fbPage of personalPages) await addPageWithTokenFallback(fbPage);

    // 2) Pages owned by / shared with business portfolios the user can
    // access. /me/accounts misses business-owned Pages even when the
    // user granted them in OAuth. Fault-tolerant: any failure here
    // (missing business_management on an older token, no businesses,
    // one bad portfolio) must not break personal discovery above.
    try {
      const businesses = await graphGetAll<{ id: string }>("/me/businesses", {
        fields: "id,name",
        limit: "100",
        access_token: userToken.accessToken,
      });
      for (const business of businesses) {
        for (const edge of ["owned_pages", "client_pages"]) {
          try {
            const pages = await graphGetAll<GraphPage>(
              `/${business.id}/${edge}`,
              {
                fields: PAGE_FIELDS,
                limit: "100",
                access_token: userToken.accessToken,
              },
            );
            for (const fbPage of pages) await addPageWithTokenFallback(fbPage);
          } catch {
            // Skip this edge/portfolio; others may still succeed.
          }
        }
      }
    } catch {
      // No business access on this token — personal Pages still count.
    }

    return accounts;
  },

  async publish(request: PublishRequest): Promise<PublishResult> {
    if (request.platform === "instagram") {
      return publishInstagram(
        request.externalId,
        request.accessToken,
        request.caption,
        request.media,
      );
    }
    return publishFacebook(
      request.externalId,
      request.accessToken,
      request.caption,
      request.media,
    );
  },
};

/* ------------------------------------------------------------------ */
/* Publishing (M4)                                                     */
/* ------------------------------------------------------------------ */

async function graphPost<T>(
  path: string,
  params: Record<string, string>,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${GRAPH_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
      cache: "no-store",
    });
  } catch {
    throw new PublishError(
      "network_error",
      "Could not reach Meta Graph API. Please try again.",
    );
  }
  const body = (await response.json().catch(() => ({}))) as T & GraphErrorBody;
  if (!response.ok || body.error) {
    const code = body.error?.code ?? null;
    // 190 = invalid/expired token, 200 = permission error: retrying the
    // same job cannot fix these; the account needs reconnecting.
    const retryable = code !== 190 && code !== 200;
    throw new PublishError(
      code ? `meta_${code}` : "meta_error",
      body.error?.message ?? `Meta Graph API error (HTTP ${response.status}).`,
      retryable,
    );
  }
  return body;
}

/**
 * Meta fetches media by URL, so it must be publicly reachable.
 * Local dev uploads (/uploads/...) and localhost URLs can never work.
 */
function requirePublicMedia(media: PublishMedia[]): void {
  for (const item of media) {
    let url: URL;
    try {
      url = new URL(item.url);
    } catch {
      throw new PublishError(
        "media_not_public",
        `Media URL is not public (${item.url}). Upload via Supabase Storage so Meta can fetch it.`,
        false,
      );
    }
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      ["localhost", "127.0.0.1", "::1"].includes(url.hostname)
    ) {
      throw new PublishError(
        "media_not_public",
        `Media URL is not public (${item.url}). Upload via Supabase Storage so Meta can fetch it.`,
        false,
      );
    }
  }
}

interface IdResponse {
  id: string;
  post_id?: string;
}

export async function publishFacebook(
  pageId: string,
  accessToken: string,
  caption: string,
  media: PublishMedia[],
): Promise<PublishResult> {
  requirePublicMedia(media);
  const images = media.filter((m) => m.type === "image");
  const videos = media.filter((m) => m.type === "video");

  if (videos.length > 0) {
    const result = await graphPost<IdResponse>(`/${pageId}/videos`, {
      file_url: videos[0].url,
      description: caption,
      access_token: accessToken,
    });
    return {
      externalPostId: result.id,
      externalUrl: `https://www.facebook.com/${result.id}`,
      note:
        media.length > 1
          ? "Facebook video post published with the first video only; extra media ignored."
          : undefined,
    };
  }

  if (images.length === 1) {
    const result = await graphPost<IdResponse>(`/${pageId}/photos`, {
      url: images[0].url,
      caption,
      access_token: accessToken,
    });
    const postId = result.post_id ?? result.id;
    return {
      externalPostId: postId,
      externalUrl: `https://www.facebook.com/${postId}`,
    };
  }

  if (images.length > 1) {
    // Multi-photo post: upload each photo unpublished, then attach all
    // to a single feed post.
    const params: Record<string, string> = {
      message: caption,
      access_token: accessToken,
    };
    for (const [i, image] of images.entries()) {
      const photo = await graphPost<IdResponse>(`/${pageId}/photos`, {
        url: image.url,
        published: "false",
        access_token: accessToken,
      });
      params[`attached_media[${i}]`] = JSON.stringify({
        media_fbid: photo.id,
      });
    }
    const result = await graphPost<IdResponse>(`/${pageId}/feed`, params);
    return {
      externalPostId: result.id,
      externalUrl: `https://www.facebook.com/${result.id}`,
    };
  }

  const result = await graphPost<IdResponse>(`/${pageId}/feed`, {
    message: caption,
    access_token: accessToken,
  });
  return {
    externalPostId: result.id,
    externalUrl: `https://www.facebook.com/${result.id}`,
  };
}

const IG_POLL_INTERVAL_MS = 5_000;
const IG_POLL_MAX_ATTEMPTS = 60; // ~5 minutes, bounded

export async function publishInstagram(
  igId: string,
  accessToken: string,
  caption: string,
  media: PublishMedia[],
): Promise<PublishResult> {
  requirePublicMedia(media);
  if (media.length === 0) {
    throw new PublishError(
      "ig_media_required",
      "Instagram posts require at least one image or video.",
      false,
    );
  }
  // Carousel publishing is out of M4 scope: first item only.
  const item = media[0];
  const containerParams: Record<string, string> =
    item.type === "video"
      ? {
          media_type: "REELS",
          video_url: item.url,
          caption,
          access_token: accessToken,
        }
      : { image_url: item.url, caption, access_token: accessToken };

  const container = await graphPost<IdResponse>(
    `/${igId}/media`,
    containerParams,
  );

  // Poll container processing until FINISHED (bounded).
  for (let attempt = 0; attempt < IG_POLL_MAX_ATTEMPTS; attempt++) {
    const status = await graphGet<{ status_code?: string; status?: string }>(
      `/${container.id}`,
      { fields: "status_code,status", access_token: accessToken },
    ).catch((error: unknown) => {
      if (error instanceof MetaApiError) {
        throw new PublishError(
          error.code ? `meta_${error.code}` : "meta_error",
          error.message,
          error.code !== 190 && error.code !== 200,
        );
      }
      throw error;
    });
    if (status.status_code === "FINISHED") break;
    if (status.status_code === "ERROR" || status.status_code === "EXPIRED") {
      throw new PublishError(
        "ig_container_error",
        `Instagram media container ${status.status_code.toLowerCase()}: ${status.status ?? "unknown error"}`,
        false,
      );
    }
    if (attempt === IG_POLL_MAX_ATTEMPTS - 1) {
      throw new PublishError(
        "ig_container_timeout",
        "Instagram media container did not finish processing in time.",
      );
    }
    await new Promise((resolve) => setTimeout(resolve, IG_POLL_INTERVAL_MS));
  }

  const published = await graphPost<IdResponse>(`/${igId}/media_publish`, {
    creation_id: container.id,
    access_token: accessToken,
  });

  let externalUrl: string | null = null;
  try {
    const mediaInfo = await graphGet<{ permalink?: string }>(
      `/${published.id}`,
      { fields: "permalink", access_token: accessToken },
    );
    externalUrl = mediaInfo.permalink ?? null;
  } catch {
    // Permalink is nice-to-have; the post is already published.
  }

  return {
    externalPostId: published.id,
    externalUrl,
    note:
      media.length > 1
        ? "Instagram carousel is not supported yet; published with the first media item only."
        : undefined,
  };
}
