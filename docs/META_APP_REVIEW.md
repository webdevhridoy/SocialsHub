# SocialsHub — Meta App Review Pack (M10)

Own-brand use works today with the owner's Meta app (app roles/testers).
**Selling SocialsHub publicly requires Meta App Review** for each
permission below, plus Business Verification for ads. This document is the
submission pack: per-permission justification, a screencast script, and
reviewer test instructions. Replace `<domain>` and the placeholder contact
email before submitting.

## App settings to complete first

- Privacy Policy URL: `https://<domain>/privacy`
- Terms of Service URL: `https://<domain>/terms`
- Data Deletion Instructions URL: `https://<domain>/data-deletion`
  (add the signed deauthorization/data-deletion callback endpoint before
  submission if Meta requires it for your app type; the page documents the
  email route until then)
- App icon, category (Business), contact email, app domains.
- Facebook Login: Valid OAuth Redirect URI `https://<domain>/api/meta/callback`.

## Permissions requested (exact scope list in `src/lib/providers/meta.ts`)

| Permission | Used for (feature) | Justification for reviewers |
|---|---|---|
| `pages_show_list` | Connect Meta: list the Pages the user manages so they can attach them to a brand. | Without it users cannot choose which Page to manage in SocialsHub. Only Pages the user administers are shown/stored. |
| `pages_read_engagement` | Read Page metadata + post engagement for analytics and the comments inbox. | Powers per-brand analytics (reach/engagement) and showing which post a comment belongs to. |
| `pages_manage_posts` | Publish/schedule Page posts (text, photo, video) created and approved by the user in the composer/calendar. | Core feature: scheduled publishing. Nothing publishes without a human approving it in SocialsHub first. |
| `pages_manage_engagement` | Reply to and hide Page comments from the unified inbox. | Users moderate their own Page comments; every reply is typed/sent by a human (AI only drafts). |
| `instagram_basic` | Discover the Instagram Business account linked to the Page and read its profile/media list. | Required to attach the correct IG account to a brand and show its media. |
| `instagram_content_publish` | Publish IG images/Reels scheduled and approved by the user. | Core feature: cross-posting approved content to Instagram. |
| `instagram_manage_comments` | Read, reply to, and hide IG comments in the unified inbox. | Same moderation workflow as Pages, for the linked IG account. |
| `pages_messaging` | Read Messenger conversations and reply from the Messages inbox. | Human agents reply to people who messaged the Page first, only inside Meta's 24-hour window (`messaging_type=RESPONSE` enforced in code). No broadcast/unsolicited DMs. |
| `instagram_manage_messages` | Read Instagram DM conversations and reply from the Messages inbox. | Same human-reply workflow for IG DMs, 24-hour window enforced. No automated/unsolicited messaging. |
| `read_insights` | Page + post insights for the analytics dashboard and weekly report. | Shows brands their own reach/engagement; read-only. |
| `instagram_manage_insights` | IG account/media insights for analytics. | Same as above for Instagram; read-only. |
| `ads_read` | Discover ad accounts and read campaign spend/results. | Shows spend/results next to organic analytics; read-only. |
| `ads_management` | Create boost campaigns and pause/activate them. | Campaigns are **always created PAUSED** under a workspace budget cap; only the workspace owner/admin can activate, typing the exact daily budget. No auto-spend. |

Also requested: `business_management` (discover business-owned Pages),
`pages_read_user_content`, `pages_manage_metadata` (webhook subscription).
Not requested:
`publish_video` beyond Page video via `pages_manage_posts`.

## How data is handled (reviewer summary)

- Tokens encrypted at rest (AES-256-GCM), server-only, never sent to the
  browser or to AI providers.
- Tenant isolation: every record is workspace-scoped and checked
  server-side; one agency cannot see another's data.
- Webhooks are HMAC-signature-verified; raw events stored for audit.
- Disconnect deletes the stored token immediately; data-deletion page
  documents full deletion within 30 days.
- No fake engagement, no mass DMs, no engagement bait — official APIs only.
- AI output is untrusted: validated, price-filtered, and human-approved;
  ads/spend/deletes/DMs are always human-gated at every autonomy level.

## Screencast script (≈3–4 minutes, record in English UI)

1. **Login + workspace** (0:00): Log in as the reviewer test user; show the
   workspace with two brands (tenant isolation + switcher).
2. **Connect Meta** (0:30): Accounts → Connect Meta → Facebook Login dialog
   showing the requested permissions → approve → Page + linked Instagram
   account appear as Connected. Mention tokens are encrypted server-side.
3. **Composer** (1:00): Create a post with an image, separate Facebook and
   Instagram captions, show both previews, save as draft.
4. **Batch approval + schedule** (1:30): Calendar → select the draft in the
   review panel → Approve + schedule into a queue slot. Show the scheduled
   chip on the calendar.
5. **Publish** (2:00): Show the post live on the Facebook Page and Instagram
   (or the destination status + permalink in SocialsHub). Note exactly-once
   publishing and the audit log entry.
6. **Comments inbox** (2:30): Inbox shows a comment flagged as a lead
   ("দাম কত?"); insert a saved reply, edit it, send as the Page; show it on
   Facebook. Hide a spam comment.
7. **Analytics** (3:00): Analytics page — reach/engagement KPIs, top posts,
   best-time heatmap; generate the weekly report.
8. **Ads, paused-first** (3:20): Ads → boost the published post (৳300/day,
   3 days) → campaign created **PAUSED**, spends ৳0 → show activation
   requiring the typed budget confirmation (do not activate, or activate
   and immediately pause on the test ad account).
9. **Disconnect + deletion** (3:45): Accounts → Disconnect (token removed);
   show Privacy / Terms / Data Deletion pages in the footer.

## Reviewer test instructions (paste into the submission)

> Test account: `reviewer@<domain>` / `<password>` (create before
> submitting; give it the manager role in the demo workspace).
> The demo workspace contains two brands with a test Facebook Page and
> linked Instagram Business account already connected. To re-test the
> connection flow, use Accounts → Disconnect, then Connect Meta and log in
> with the provided Facebook test user, which administers the test Page.
> Suggested path: Composer (create draft) → Calendar (batch approve +
> schedule 2 minutes ahead) → wait for publish → Inbox (reply to the seeded
> comment) → Analytics (Sync insights) → Ads (create a paused boost; it
> spends nothing until an owner activates it). All actions appear under
> Audit log. Data deletion: Dashboard → Accounts → Disconnect removes the
> token; full deletion instructions are at https://<domain>/data-deletion.

## Before submitting — checklist

- [ ] Real domain live over HTTPS; privacy/terms/data-deletion URLs resolve.
- [ ] Placeholder contact email replaced everywhere (`src/components/legal-page.tsx`).
- [ ] Reviewer test user + Facebook test user created and verified end-to-end.
- [ ] Screencast recorded following the script above (show the permission dialog).
- [ ] Business Verification completed (required for `ads_management` at scale).
- [ ] App in Live mode only after approval; keep testers on the app until then.
- [ ] GitHub repo private; no secrets in repo history.
