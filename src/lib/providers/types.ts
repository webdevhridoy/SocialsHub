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

export interface SocialProvider {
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
