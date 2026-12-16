# SocialsHub — Automation Compliance Rules

Checked 2026-12-14 against Meta, Vercel, and cron-job.org documentation/terms.
Goal: never get a Page, Instagram account, Meta app, ad account, or hosting
project disabled/suspended because of automation.

## Meta (Facebook / Instagram / Ads) — the big one

Safe route, and the only route SocialsHub uses:

1. **Official Graph API only**, with the user's own Meta app and OAuth consent.
   No password bots, browser-extension auto-posters, scrapers, auto-like /
   auto-follow / auto-comment tools, or bought engagement. Meta's Terms bar
   accessing/collecting data by automated means without permission; the
   approved API with granted permissions is that permission.
2. **Own brands first, App Review before customers.** While the app is
   unpublished/development, only people with a role on the app can connect
   (Standard Access). Before any outside business connects, each permission
   needs Advanced Access via App Review + Business Verification + Tech
   Provider status. Request only permissions the shipped feature uses.
3. **Spam policy is about behaviour, not the tool.** Meta prohibits posting /
   sharing / engaging "either manually or automatically, at very high
   frequencies", and may restrict lower-frequency accounts when other spam
   signals exist (repetitive content, inauthenticity). So: low frequency
   (planned 2 posts/day/brand), varied original captions, no identical
   reposts across Pages, no mass posting to groups/other Pages.
4. **No fake engagement / engagement bait.** No buying/trading likes,
   followers, views, shares, comments; no giveaways for engagement; do not
   ask people to like/comment/share/tag just for reach (demoted, repeat =
   Page-level demotion). Genuine service CTA (order link, WhatsApp) is fine.
5. **True claims only.** Prices/discounts/delivery checked against the real
   shop on posting day. No misleading claims, fake reviews, or unconfirmed
   numbers ("500+ happy customers", free delivery, 24/7 support) until true.
6. **AI-content label.** Photorealistic AI image/video or realistic AI audio
   must carry Meta's AI label. SocialsHub does not set that label, so avoid
   photorealistic AI people/scenes/voices in scheduled posts, or publish
   those manually with the label ON. Real product photos + designed
   graphics/text are fine.
7. **Comments/inbox:** reply only on our own posts, personalised, human
   approved. No mass unsolicited DMs, no automated engagement on other
   people's content, no follow/unfollow churn.
7a. **Messenger / Instagram DM (Messages inbox):** official Send API +
   webhooks only (`pages_messaging`, `instagram_manage_messages`).
   Replies are human-typed/sent and only inside Meta's **24-hour
   standard messaging window** after the person's last inbound message
   (`messaging_type=RESPONSE`); SocialsHub blocks sends outside it
   instead of using messaging tags. No broadcast, no unsolicited
   first-contact DMs, no auto-reply bots. Webhook fields: Page
   `messages` + `messaging_postbacks`, Instagram `messages` (plus
   per-Page `subscribed_apps`). Unpublished app = own/tester accounts
   only; customers need App Review for both messaging permissions.
8. **Ads:** campaigns are always created PAUSED in SocialsHub; activation is
   manual, owner/admin only, with a daily budget cap. Follow Meta Advertising
   Standards (no misleading claims, no before/after, no personal-attribute
   targeting copy). Social-issues/elections/politics ads need separate ID
   confirmation — not needed for normal product ads; do not run them.
9. **Rate limits:** Instagram API publishing is capped per account per 24h
   (Meta documents 100 API-published posts/24h; carousel counts as one) —
   planned volume is far below. On any 429/rate-limit or uncertain publish
   result: stop, verify what actually published, never blind-retry
   (duplicates look like spam).
10. **Never evade enforcement.** Do not create new Pages/portfolios/accounts
    to get around a restriction. A restricted portfolio (e.g. the earlier
    "Rafiq Dev Agency" one) stays untouched. Keep a backup admin profile with
    full control of each Page in case the main profile is checkpointed.
11. **Tokens/secrets:** Page/IG tokens encrypted at rest, never logged, never
    shared. Never collect a user's Meta password — OAuth only.

## Vercel (hosting)

- **Hobby plan = personal / non-commercial use only** (Vercel Terms §4).
  SocialsHub testing with own brands is the current phase; before charging
  customers or running client work commercially, move to **Pro** — Vercel can
  disable Hobby projects that break this, with or without notice.
- Stay inside fair-use limits (bandwidth, function invocations, Blob size).
  Exceeding Hobby limits can pause the team for ~30 days.

## cron-job.org (scheduler ping)

- Free, fair use; a job may run at most once per minute — our 1-minute job
  is allowed, but prefer every 5 minutes once testing is done (posts then go
  out within 5 minutes of schedule; kinder to a donation-funded service).
- **A job that fails >25 times in a row is auto-disabled.** A wrong
  CRON_SECRET (401 every minute) will kill the job in ~25 minutes — fix
  secrets fast and check History after any change.
- 30-second execution timeout; endpoint must respond quickly (publish sweep
  is bounded to 20 destinations).

## Telegram Bot API (alerts, Phase 1)

Checked 2026-12-15 against Telegram Bots FAQ / Bot API docs:
avoid >1 message/sec to a single chat, >20/min to a group, ~30/sec
bulk; exceeding returns HTTP 429 with `parameters.retry_after`.
Message text limit 4096 chars. SocialsHub sends only to one owner
chat (publish success/failure, once-daily report, deduped viral
milestones), serializes sends >=1.1s apart, truncates to 4096
chars, and waits `retry_after` (capped) once on 429. No broadcast,
no unsolicited messages to customers. Inert without
TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID.

## Operating checklist before scaling automation

- [ ] Meta app: Business Verification + App Review (Advanced Access) +
      Tech Provider before first outside customer connects.
- [ ] Real legal contact email on /privacy, /terms, /data-deletion.
- [ ] Vercel Pro before commercial/customer use.
- [ ] Cron at 5-minute interval, History showing 200s, failure alerts on.
- [ ] Per-brand posting caps + duplicate-content check in the composer.
- [ ] AI-label handling decided (avoid photorealistic AI, or label support).
