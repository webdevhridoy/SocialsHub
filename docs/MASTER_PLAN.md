# Social Media Management Platform — Master Plan

Name: **SocialsHub**
Repository: https://github.com/webdevhridoy/SocialsHub
Owner: Rafiqul Islam
Date: 2026-12-13
Status: Planning — nothing built yet

## 1. Purpose

One web application to manage all social media for multiple brands:
post creation, scheduling, publishing, comments, analytics, and ads.

First brands: Krishi Bazar, TurfFlow, Raifa's Mart, Rafiq Rides, Tasty Club.
Later: ConnectHomse Ltd., Aaraf Hazz & Umrah Service, and possibly client brands (SaaS).

## 2. Roles — who does what

| Who | Responsibility |
|---|---|
| **Antigravity** | Writes the code. Implements ONE milestone at a time. Commits to GitHub. Never changes scope on its own. |
| **ChatGPT** | Reviews only: the plan, the database schema, and each GitHub pull request / diff. Flags bugs, security issues, and simpler alternatives. Does not rewrite code directly. |
| **Muse** | Product + operations: writes specs and prompts, Meta app / Page / Instagram / ads setup guidance, real Bangla content, live testing in the browser, verifying scheduled/published posts, compliance checks, documentation, and final acceptance. |
| **Rafiqul (owner)** | Final decisions, approvals, Meta account logins, and any payment / ad budget approval. |

Rule: **GitHub is the single source of truth.** No AI edits the same code at the same time.
Secrets (`.env`, Meta tokens) are never pasted into any AI chat.

## 3. Scope decision

Start with **Facebook Pages + Instagram Business only**.
One Meta integration covers posts, Reels, comments, insights, and ads.
TikTok / YouTube / LinkedIn / X come in a later phase — each needs its own API approval.

For the owner's own brands, the app works with the owner's own Meta app.
Selling it as a public SaaS later requires Meta App Review for each permission,
so build SaaS-ready (multi-workspace) from day one, but do not block the MVP on App Review.

## 4. Tech stack

- Next.js (App Router) + TypeScript + Tailwind CSS
- Prisma + PostgreSQL
- Supabase Storage (or S3-compatible) for media
- Auth.js (NextAuth) for authentication — Clerk was explicitly skipped by the owner on 2026-12-13
- Background worker for scheduled publishing: Inngest (chosen for MVP; BullMQ + Redis is a later option)
- Hosting: Vercel for the web app; Inngest handles scheduled/background jobs for the MVP

## 5. Core modules

1. **Workspaces / brands** — each brand has its own accounts, logo, WhatsApp number, caption style, posting times.
2. **Account connection** — Meta OAuth; list Pages + linked Instagram accounts; store tokens encrypted.
3. **Post composer** — write once, per-platform caption variants (Facebook link vs Instagram profile-link CTA + hashtags), image/video upload, platform previews, Bangla AI caption help (later phase).
4. **Calendar + scheduler** — month/week calendar, queue times, weekly batch approval, draft → approved → scheduled → published/failed states.
5. **Publishing engine** — worker publishes at the scheduled time, retries with backoff, records the real post ID/URL, never double-posts (idempotency key per post + destination).
6. **Comments inbox** — Facebook + Instagram comments in one list, reply as the Page/account, flag leads, hide spam.
7. **Analytics** — reach, engagement, followers, best posts, per brand and combined.
8. **Ads** — boost an existing post, create campaigns/ad sets/ads, budget control, spend + results. Always created PAUSED first; owner activates.

## 6. Data model (first draft — ChatGPT to review)

- `User` — id, email, name
- `Workspace` — id, name (brand), logoUrl, whatsapp, timezone (default Asia/Dhaka)
- `WorkspaceMember` — workspaceId, userId, role (owner/editor/viewer)
- `SocialAccount` — workspaceId, platform (facebook/instagram), externalId (Page/IG id), name, username, accessTokenEncrypted, tokenExpiresAt, status
- `Media` — workspaceId, url, type (image/video), size, width, height, duration
- `Post` — workspaceId, createdBy, status (draft/approved/scheduled/publishing/published/failed), scheduledAt (UTC), createdAt
- `PostDestination` — postId, socialAccountId, caption, mediaIds, status, externalPostId, externalUrl, error, idempotencyKey (unique)
- `Comment` — socialAccountId, externalId, postExternalId, authorName, text, repliedAt, status (new/replied/flagged/hidden)
- `AdAccount` — workspaceId, externalId, name, currency, status
- `Campaign` — workspaceId, adAccountId, externalId, name, objective, status, dailyBudget
- `JobLog` — type, refId, status, message, createdAt (audit trail for publishing/ads actions)

All times stored in UTC, displayed in Asia/Dhaka.

## 7. Meta permissions (request only what the phase needs)

- Phase 1–2: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`,
  `instagram_basic`, `instagram_content_publish`
- Comments: `pages_manage_engagement`, `instagram_manage_comments`
- Analytics: `read_insights`
- Ads: `ads_read`, `ads_management`, `business_management`

## 8. Security rules (non-negotiable)

- Access tokens encrypted at rest (AES-256-GCM), never sent to the browser.
- Meta app secret and all keys only in server environment variables.
- Webhook signature verification for Meta callbacks.
- Every publish/ad action writes a JobLog entry.
- Ads are always created PAUSED; a human activates them.
- No fake engagement, no mass DMs, no engagement bait — official APIs only.

## 9. Milestones (build in this order, one at a time)

| # | Milestone | Done when |
|---|---|---|
| M1 | Foundation: repo, auth, workspaces/brands CRUD, dashboard shell | Owner can log in and create the 5 brand workspaces |
| M2 | Meta connection: OAuth, list Pages + IG accounts, encrypted token storage | Krishi Bazar Page + @krishibazar.si appear as connected |
| M3 | Composer + media library: create draft, per-platform captions, previews | A draft post with image exists for FB + IG variants |
| M4 | Scheduler + publishing worker: queue, publish, retry, status, post URL saved | A test post publishes itself at the scheduled time, exactly once |
| M5 | Calendar + batch approval UI | A week of posts can be approved in one screen |
| M6 | Comments inbox | New FB/IG comments appear; reply posts as the Page |
| M7 | Analytics dashboard | Reach/engagement per brand for last 7/28 days |
| M8 | Ads: boost post + campaign creation (paused) + spend report | A paused campaign exists in Ads Manager, created from the app |

Each milestone: Antigravity builds → pull request on GitHub → ChatGPT reviews the diff →
Muse tests it live with real brand accounts/content → owner approves → merge → next milestone.

## 10. Acceptance test for the MVP (M1–M5)

Create one Krishi Bazar post in the app, schedule it for Facebook + Instagram,
approve it, and watch it publish on both at the scheduled time with correct
Bangla captions — without opening Facebook or Instagram.
