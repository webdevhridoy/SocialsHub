/**
 * Coming-soon provider descriptors (M10).
 *
 * TikTok / YouTube / LinkedIn each need their own developer app +
 * API review, so M10 ships honest capability descriptors only — the
 * Accounts page shows "coming soon" cards with NO connect button.
 * When a provider is approved, it implements SocialProvider
 * (src/lib/providers/types.ts) like Meta does; nothing here pretends
 * a connection exists.
 */

export interface ProviderStub {
  id: "tiktok" | "youtube" | "linkedin";
  name: string;
  tagline: string;
  /** What the finished adapter will support (capability descriptor). */
  capabilities: {
    publish: boolean;
    schedule: boolean;
    comments: boolean;
    analytics: boolean;
    ads: boolean;
  };
  /** What blocks it today — shown to the user, never hidden. */
  blocker: string;
  docsUrl: string;
}

export const PROVIDER_STUBS: ProviderStub[] = [
  {
    id: "tiktok",
    name: "TikTok",
    tagline: "Publish and schedule TikTok videos, read comments and insights.",
    capabilities: {
      publish: true,
      schedule: true,
      comments: true,
      analytics: true,
      ads: false,
    },
    blocker:
      "Needs a TikTok developer app with Content Posting API approval (audit required before public posting).",
    docsUrl: "https://developers.tiktok.com/",
  },
  {
    id: "youtube",
    name: "YouTube",
    tagline: "Upload Shorts and videos, track comments and channel analytics.",
    capabilities: {
      publish: true,
      schedule: true,
      comments: true,
      analytics: true,
      ads: false,
    },
    blocker:
      "Needs a Google Cloud project with YouTube Data API v3 + OAuth consent verification (upload scope is restricted).",
    docsUrl: "https://developers.google.com/youtube/v3",
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    tagline: "Post to company pages, read engagement, manage comments.",
    capabilities: {
      publish: true,
      schedule: true,
      comments: true,
      analytics: true,
      ads: false,
    },
    blocker:
      "Needs a LinkedIn developer app with Community Management API approval (partner program).",
    docsUrl: "https://learn.microsoft.com/en-us/linkedin/",
  },
];
