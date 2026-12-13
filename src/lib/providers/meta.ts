import "server-only";
import type {
  DiscoveredAccount,
  OAuthToken,
  SocialProvider,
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

/** Permissions requested in M2 (master plan §7). */
export const META_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "instagram_basic",
  "instagram_content_publish",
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
    // Page tokens derived from a long-lived user token do not expire;
    // if Meta ever reports a user-token expiry we surface it as a hint.
    const tokenExpiresAt =
      userToken.expiresIn && userToken.expiresIn > 0
        ? new Date(Date.now() + userToken.expiresIn * 1000)
        : null;

    let path: string | null = "/me/accounts";
    let params: Record<string, string> = {
      fields:
        "id,name,access_token,instagram_business_account{id,username,profile_picture_url}",
      limit: "100",
      access_token: userToken.accessToken,
    };

    // Follow paging.next for users managing many Pages (agency case).
    while (path) {
      const page: PagesResponse = await graphGet<PagesResponse>(path, params);
      for (const fbPage of page.data ?? []) {
        if (!fbPage.access_token) continue; // no Page token => cannot manage it
        accounts.push({
          platform: "facebook",
          externalId: fbPage.id,
          name: fbPage.name,
          username: null,
          profileUrl: `https://www.facebook.com/${fbPage.id}`,
          accessToken: fbPage.access_token,
          tokenExpiresAt,
          scopes: [...META_SCOPES],
          capabilities: {
            publishPosts: true,
            publishReels: true,
            readEngagement: true,
            comments: false, // M6, needs pages_manage_engagement
            insights: false, // M7, needs read_insights
          },
        });
        const ig = fbPage.instagram_business_account;
        if (ig) {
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
            capabilities: {
              publishPosts: true,
              publishReels: true,
              readEngagement: true,
              comments: false, // M6, needs instagram_manage_comments
              insights: false, // M7, needs read_insights
            },
          });
        }
      }
      const next = page.paging?.next;
      if (!next) break;
      const nextUrl = new URL(next);
      path = nextUrl.pathname.replace(`/${META_GRAPH_VERSION}`, "");
      params = Object.fromEntries(nextUrl.searchParams.entries());
    }
    return accounts;
  },
};
