# SocialsHub

Agency-first, AI-native social media management SaaS: post creation,
scheduling, publishing, comments, analytics, ads, and an AI marketing
agent that executes approved tasks. For agencies, businesses, and creators.

First brands: Krishi Bazar, TurfFlow, Raifa's Mart, Rafiq Rides, Tasty Club.
First platforms: Facebook Pages + Instagram Business (Meta).

## Stack

- Next.js (App Router) + TypeScript (strict) + Tailwind CSS
- Prisma + PostgreSQL
- Auth.js (NextAuth v5), email/password credentials, bcrypt hashing
- Supabase Storage for media (M3; local `public/uploads` dev fallback)
- BullMQ + Redis for scheduled publishing / background jobs (M4)

## Status: M10 — SaaS launch (all milestones M1–M10 built)

M1 (foundation): landing page, register/login, protected dashboard shell,
workspace + client switcher, clients CRUD with brand profiles, workspace
settings, tenant isolation enforced server-side.

M2 (Meta connection): Connect Meta OAuth flow (`/api/meta/connect` →
`/api/meta/callback`) with HMAC-signed state bound to user/workspace/client,
Facebook Page + linked Instagram Business account discovery, AES-256-GCM
encrypted token storage (`TOKEN_ENCRYPTION_KEY`), Accounts page listing
connected accounts per client with status/expiry and disconnect (clears
tokens).

M3 (composer + media): per-client media library (upload image/video with
type/size validation + sha256 checksum, Supabase Storage via REST or a
dev-only local `public/uploads` fallback with a UI warning), post composer
with per-destination captions, "Adapt for Instagram" helper (strips links,
appends hashtags), media picker, FB/IG live preview, draft → in review →
approve+schedule flow with role gates (editor+ create/edit, manager+
approve/schedule), posts table, tenant isolation throughout.

M4 (publishing worker): BullMQ + Redis queue (`social-publishing`, one job
per destination, job id = idempotency key), a separate worker process
(`npm run worker`, concurrency 5) with a 60s DB sweep that re-enqueues due
posts, and an exactly-once publishing core — destinations are claimed with
a conditional DB update, so duplicate jobs/restarts never double-post.
Facebook: text, single/multi-photo, and video posts. Instagram: image and
Reels containers with bounded status polling and permalink capture. Media
must have a public URL (Supabase Storage) — local `/uploads` media fails
with a clear `media_not_public` error. Retryable failures retry up to 5
attempts with exponential backoff; every attempt writes a `JobLog` row.

M5 (calendar + batch approval): month/week content calendar per client
(client timezone, status filters, post chips linking to the composer),
per-client posting queue times (default 11:00, 19:00, editable on the
Clients page), and a weekly batch-review panel on the calendar page —
select draft/in-review posts and approve+schedule them in one action
(existing future times are kept; the rest get the next queue slots in
selection order, skipping occupied slots), reject them, or just fill
queue slots without changing status. Dashboard home shows real counts
(scheduled this week, in review, published, failed) and the next five
scheduled posts. Timezone/queue math is dependency-free (Intl) and
covered by `npx tsx scripts/test-time.ts`.

M6 (comments inbox): Facebook + Instagram comments for the active
client in one inbox (`/dashboard/inbox`) — platform/status/lead
filters, lead auto-detection (Bangla/English/Banglish price, demo,
order, inbox keywords), thread view with our replies, reply as the
Page/IG account (editor+), hide spam (manager+), resolve/reopen,
lead flag, assignment to workspace members, per-client saved replies
(CRUD on the inbox page; TurfFlow/Krishi Bazar templates seeded with
honest no-invented-price wording), and a manual "Sync comments now"
(manager+) that pulls recent comments from Graph. Dashboard home
shows open-comment and open-lead counts. Comment logic is pure and
covered by `npx tsx scripts/test-comments.ts`.

M7 (analytics): per-client analytics dashboard (`/dashboard/analytics`)
with 7/28/90-day ranges — KPI cards (followers latest, reach,
impressions, engaged users, engagement rate, comments, leads) with
previous-period deltas (null-safe: missing/zero previous shows "—",
never Infinity), a server-rendered SVG daily reach/engagement trend
(no chart dependency), top-posts table with engagement rate,
best-posting-time heatmap (weekday × hour in the client timezone,
ranked by average engagement), platform split, and a generated
weekly report (Markdown snapshot stored in `reports`, copy-friendly
for WhatsApp/email, Bangla greeting + English headings). "Sync
insights now" (manager+) pulls Meta account-daily insights (last 28
days) and recent post/media insights; every metric is fetched
independently, so a metric Meta does not expose for an account is
stored as null with a warning instead of failing the sync.
Aggregation is pure and covered by `npx tsx scripts/test-analytics.ts`.

M8 (ads, safety-first): boost a published Facebook/Instagram post
from `/dashboard/ads` — objective, audience (age/gender/countries/
interests), daily budget in BDT and duration, with a review summary
showing maximum possible spend. Ad accounts are discovered during
Connect Meta (`/me/adaccounts`, needs the user token) and assigned
to clients on the Accounts page; spend/impressions/clicks/results
sync into daily snapshots. Pure money/payload logic is covered by
`npx tsx scripts/test-ads.ts`.

M9 (AI marketing agent): per-client agent at `/dashboard/agent` —
autonomy settings (0–4), weekly content-plan generation, boost
suggestions from top posts, plus AI caption help in the composer and
AI reply drafts in the inbox. AI output is untrusted data: strict
schema validation (`src/lib/ai-agent.ts`), an invented-price filter
(any ৳/tk/BDT amount not present in brand context is flagged in the
UI), prompt-injection delimiters around comment/post text, and no
tokens/secrets in prompts. Plans land as PROPOSED `AiTask`s; a
manager approves them into in-review posts with queue-slot times for
batch approval (direct scheduling only at autonomy ≥ 3 with the
approver's checkbox). Approving a boost suggestion only records the
decision and hands off to the Ads page — creation stays paused-first
and activation owner/admin-only (M8). Model calls log usage/cost
(`ai_generations`). Pure logic is covered by
`npx tsx scripts/test-ai-agent.ts`.

M10 (SaaS launch): plans with server-side usage limits
(free 1 client/2 accounts/1 seat/20 AI-mo; starter 5/10/3/200;
agency 50/100/20/2000 — seeded owner workspace is agency so the
owner is never blocked), team invites with copyable links (only the
token hash is stored; email must match to accept; last-owner and
admin-cannot-grant-owner protections), Stripe billing scaffold
(checkout + signed webhook only when keys are configured — otherwise
owner manual activation, audit-logged), public landing with pricing/
FAQ, privacy/terms/data-deletion pages, security headers, health
endpoint, in-memory rate limits on AI + invite acceptance, audit-log
viewer, TikTok/YouTube/LinkedIn coming-soon descriptors (no fake
connect buttons), Dockerfile + docker-compose, and deployment /
Meta App Review docs. Pure logic is covered by
`npx tsx scripts/test-launch.ts`.

### Launch checklist (M10)

- [ ] Live setup with owner: Neon + Vercel (Blob media, cron
      publishing — no worker/Redis needed) + Meta app — see
      `docs/DEPLOYMENT.md` (env checklist, webhook URLs, acceptance
      test).
- [ ] Replace placeholder contact email (`src/components/legal-page.tsx`)
      and confirm privacy/terms/data-deletion pages on the real domain.
- [ ] Make the GitHub repo private before real client data.
- [ ] Meta App Review per permission + Business Verification for ads —
      pack in `docs/META_APP_REVIEW.md`.
- [ ] Optional: Stripe keys + price ids to enable paid checkout
      (manual activation works without them); SMTP for invite emails;
      OpenAI key for real AI generation (template fallback otherwise).

### AI agent autonomy + OpenAI setup (M9)

| Level | Meaning |
|---|---|
| 0 | Recommendations only — creates nothing |
| 1 | Drafts & reports (default) — plans/captions/replies for approval |
| 2 | Schedule approved content into queue slots |
| 3 | Publish approved content — approver may schedule in one step |
| 4 | Execute within configured limits |

At **every** level, ads activation, spend, budget changes, deletes,
DMs and sending replies always need explicit human approval; the
agent never gets direct DB/API access, only the tenant/role-checked
server actions.

Set `OPENAI_API_KEY` in the server environment to enable AI
generation (`OPENAI_MODEL` optional, default `gpt-4o-mini` — a
weekly plan costs well under a cent at mini rates; usage is logged
per generation). **Without a key** (or on AI error/invalid output)
the agent uses a deterministic Bangla template fallback built from
the brand profile, clearly labeled in the UI, with no prices.

### Ads safety rules (M8, non-negotiable)

- **Everything is created PAUSED.** Campaign, ad set and ad payloads
  hard-code `status: "PAUSED"` in `src/lib/ads.ts` (no parameter can
  change it), re-asserted in `src/lib/meta-ads.ts` immediately before
  each Marketing API request, and asserted in tests. A created boost
  spends ৳0.
- **Activation is owner/admin only** and requires typing the exact
  daily budget as confirmation. It is the only code path that can
  send `ACTIVE`; there is no auto-activation anywhere. Partial
  activation failure rolls everything back to PAUSED, and partial
  creation failure records the provider ids, marks the campaign
  failed, and explicitly pauses anything created.
- **Workspace daily budget cap** (`Workspace.maxDailyAdBudgetMinor`,
  default 500000 = ৳5,000/day) is enforced server-side on campaign
  creation AND re-checked at activation. Only the workspace owner
  can change the cap (Ads page).
- **Pause is manager+** so spend can always be stopped quickly.
  Every ads mutation (create/activate/pause/cap/assign/sync) writes
  a `JobLog` audit entry with budget, cap and actor.
- Money is integer minor units (poisha) end to end; BDT parsing for
  budget/confirmation fields is strict (`500`, `500.50`, `1,000`,
  `৳500` — anything ambiguous is rejected).

### Ads permissions (M8)

Ads need `ads_read` + `ads_management`, now in the OAuth scope list.
**Accounts connected before M8 must reconnect once** (Accounts page →
Connect Meta) to grant them — ad-account discovery runs during that
connect, because it needs the user token (which is deliberately not
stored). The connecting user also needs an ads role on the ad
account in Meta Business Settings. **Public SaaS use of ads
permissions requires Meta App Review** (and likely Business
Verification); own-brand use works with the owner's own Meta app
and ad accounts first. Leads/Sales objectives may additionally need
a lead form / pixel on the ad account — if Meta rejects creation,
the campaign is marked failed and anything created stays PAUSED.

### Analytics permissions (M7)

Insights need `read_insights` (Facebook Page) and
`instagram_manage_insights` (Instagram), now in the OAuth scope list.
**Accounts connected before M7 must reconnect once** (Accounts page →
Connect Meta) to grant them; until then sync reports permission
warnings per metric and stores what it can. Meta renames/deprecates
insight metrics over time — unavailable metrics stay null (shown as
"—"), never invented zeros.

### Comments permissions + webhook setup (M6)

Reply/hide needs `pages_manage_engagement` (Facebook) and
`instagram_manage_comments` (Instagram), now in the OAuth scope list.
**Accounts connected before M6 must reconnect once** (Accounts page →
Connect Meta) to grant them; until then reply/hide fail with a clear
permission message and local status is left unchanged.

For real-time comments, configure Meta webhooks:

1. In `.env` set `META_WEBHOOK_VERIFY_TOKEN` to any secret string you
   choose (and keep `META_APP_SECRET` set — deliveries are verified
   with its HMAC-SHA256 signature).
2. Meta app dashboard → Webhooks: callback URL
   `https://<your-domain>/api/webhooks/meta`, verify token = the same
   value. Subscribe the **Page** object field `feed` and the
   **Instagram** object field `comments`.
3. Subscribe each Page to the app (Graph API
   `POST /{page-id}/subscribed_apps` with the Page token, field
   `feed`); Instagram accounts receive comment webhooks once the app
   subscription exists and the account is connected.
4. Deliveries are signature-verified, stored raw in `webhook_events`,
   and comment changes are upserted best-effort (matched by Page/IG
   id). Manual sync remains available as a fallback/reconciliation.

### Running the worker (M4)

Requirements: Redis reachable at `REDIS_URL` (see `.env.example`), plus the
same `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY` and Meta env as the web app.

```bash
npm run worker   # separate process; run alongside `npm run dev` / `npm start`
```

Scheduling a post enqueues a delayed job per destination; if Redis is
down at schedule time, scheduling still succeeds and the worker's sweep
publishes due posts once Redis/worker are back. Publishing semantics are
covered without DB/Redis/Meta by `npx tsx scripts/test-publishing.ts`.

On Neon+Vercel there is no worker: leave `REDIS_URL` empty and set
`CRON_SECRET`; the secured `/api/cron/publish` endpoint publishes due
posts inline through the same exactly-once core (daily Vercel Cron
fallback in `vercel.json`; every-5-minutes via an external scheduler
on Hobby — see `docs/DEPLOYMENT.md`). Covered by
`npx tsx scripts/test-deploy-adapt.ts`.

### Media storage setup (M3)

On Vercel, connect a Blob store to the project (sets
`BLOB_READ_WRITE_TOKEN`); uploads go to Vercel Blob via REST. Alternative:
set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and optionally
`SUPABASE_STORAGE_BUCKET` (default `media`) in `.env`, and create a public
bucket with that name in Supabase Storage (Blob wins if both are set).
Without either, uploads fall back to local `public/uploads/` — dev only,
lost on redeploy (and never persisted on Vercel).

### Meta app setup (one-time, required for M2)

1. Create an app at https://developers.facebook.com/apps and add the
   **Facebook Login** product.
2. Facebook Login → Settings → Valid OAuth Redirect URIs: add
   `http://localhost:3000/api/meta/callback` (your real domain in production).
3. In `.env` set `META_APP_ID`, `META_APP_SECRET`,
   `META_REDIRECT_URI="http://localhost:3000/api/meta/callback"`, and
   `TOKEN_ENCRYPTION_KEY` (generate: `openssl rand -base64 32`).
4. Restart, open Dashboard → Accounts, click **Connect Meta**, and approve
   the requested permissions (`pages_show_list`, `pages_read_engagement`,
   `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`).

Notes: Page tokens derived from a long-lived user token do not expire;
Instagram rows store the linked Page token (IG Graph API calls use it).
Public SaaS use needs Meta App Review for these permissions.

## Setup

Requirements: Node.js 20+, PostgreSQL 14+.

```bash
cp .env.example .env
# Edit .env:
#   DATABASE_URL  — your PostgreSQL connection string
#   AUTH_SECRET   — generate with: openssl rand -base64 32
npm install          # also runs prisma generate
npx prisma migrate dev   # creates tables from prisma/schema.prisma
npm run db:seed          # seeds owner + workspace + 5 clients
npm run dev              # http://localhost:3000
```

### Seeded local-dev login

> Local development only — never use these credentials in a real deployment.

- Email: `owner@socialshub.local`
- Password: `socialshub-dev-123`
- Workspace: **Rafiq Agency** with clients Krishi Bazar, TurfFlow,
  Raifa's Mart, Rafiq Rides, Tasty Club (each with a brand profile).

Override with `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD` before seeding.

### Useful commands

```bash
npm run typecheck    # tsc --noEmit
npm run build        # production build
npm run db:validate  # prisma validate
npm run db:studio    # browse the database
```

## How this project is built

| Role | Who |
|---|---|
| Builder | Muse (lead) / Antigravity — one milestone at a time |
| Reviewer | ChatGPT — reviews the plan and each PR diff |
| Product / operations / testing | Muse — specs, Meta setup, content, live verification |
| Owner / final approval | Rafiqul Islam |

GitHub is the single source of truth. Secrets never go in this repo or in AI chats.

## Docs

- [Master plan](docs/MASTER_PLAN.md) — scope, data model, security rules, milestones M1–M10
- [Deployment guide](docs/DEPLOYMENT.md) — hosting options, env checklist, webhooks, acceptance test
- [Meta App Review pack](docs/META_APP_REVIEW.md) — per-permission justifications, screencast script, reviewer instructions
- [Antigravity prompt](docs/ANTIGRAVITY_PROMPT.md) — builder instructions
- [ChatGPT review prompt](docs/CHATGPT_REVIEW_PROMPT.md) — reviewer instructions
