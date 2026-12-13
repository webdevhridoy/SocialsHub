import type { SocialPlatform } from "@prisma/client";

/**
 * Provider adapter contract (master plan §11). Every social platform
 * implements this interface; publishing (M4), comments (M6) and analytics
 * (M7) will extend it. Organic publishing and paid ads stay separate —
 * ads get their own AdProvider in M8.
 */

export interface DiscoveredAccount {
  platform: SocialPlatform;
  externalId: string;
  name: string;
  username: string | null;
  profileUrl: string | null;
  /** Plaintext access token — caller must encrypt before storing. */
  accessToken: string;
  tokenExpiresAt: Date | null;
  scopes: string[];
  capabilities: Record<string, boolean>;
}

export interface OAuthToken {
  accessToken: string;
  /** Seconds until expiry, when the provider reports it. */
  expiresIn: number | null;
}

/** One media item attached to a post being published. */
export interface PublishMedia {
  url: string;
  type: "image" | "video";
}

export interface PublishRequest {
  platform: SocialPlatform;
  /** Facebook Page id or Instagram Business account id. */
  externalId: string;
  /** Plaintext access token (decrypted by the publishing core). */
  accessToken: string;
  caption: string;
  media: PublishMedia[];
}

export interface PublishResult {
  externalPostId: string;
  externalUrl: string | null;
  /** Limitation note, e.g. extra media ignored on Instagram. */
  note?: string;
}

/**
 * Publishing failure. `retryable=false` means retrying cannot help
 * (e.g. media URL is not public, Instagram post without media) — the
 * publishing core marks the destination failed immediately instead of
 * burning BullMQ retries. Messages must never contain tokens.
 */
export class PublishError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  constructor(code: string, message: string, retryable = true) {
    super(message);
    this.name = "PublishError";
    this.code = code;
    this.retryable = retryable;
  }
}

/** The slice of a provider the publishing core depends on (injectable in tests). */
export interface PublishProvider {
  publish(request: PublishRequest): Promise<PublishResult>;
}

export interface SocialProvider extends PublishProvider {
  readonly id: string;
  /** True when all required env vars for this provider are present. */
  isConfigured(): boolean;
  /** OAuth dialog URL the user is redirected to. */
  getAuthUrl(state: string): string;
  /** Exchange the OAuth `code` for a short-lived user token. */
  exchangeCode(code: string): Promise<OAuthToken>;
  /** Exchange a short-lived token for a long-lived one. */
  getLongLivedToken(shortLivedToken: string): Promise<OAuthToken>;
  /**
   * List the accounts this user token can manage (for Meta: every Facebook
   * Page plus its linked Instagram Business account).
   */
  listAccounts(userToken: OAuthToken): Promise<DiscoveredAccount[]>;
}
