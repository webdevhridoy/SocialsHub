# SocialsHub — Deployment Guide (M10 + Neon/Vercel adaptation)

**Primary path (owner's choice): Neon (Postgres) + Vercel (web app,
Blob media storage, cron publishing).** No always-on worker and no
Redis are required on this path: scheduled posts publish through the
secured `/api/cron/publish` endpoint, and media uploads go to Vercel
Blob (local disk does not persist on Vercel). The BullMQ worker
remains an optional upgrade for minute-accurate publishing with
backoff retries (Option A2 / B / C below).

> **First live test needs the owner:** a Neon database, a Vercel
> project and a Meta app are account-bound; Muse cannot create them.
> Budget ~10 minutes with click-by-click guidance, then run the
> acceptance test at the bottom.

## Option A — Neon + Vercel (primary, no worker)

| Piece | Service | Notes |
|---|---|---|
| Web app | Vercel | Import the GitHub repo; framework preset Next.js. Set all env vars below. |
| Postgres | Neon | `DATABASE_URL` = **pooled** string (host contains `-pooler`, `?sslmode=require&pgbouncer=true`). `DIRECT_URL` = non-pooled string, migrations only. |
| Media | Vercel Blob | Vercel project → Storage → Create Blob store with **Public** access (not Private) → tick “Add a read-write token env var to this connection” → Connect. This sets `BLOB_READ_WRITE_TOKEN`; do not revoke that token. Uploads are public URLs Meta can fetch. Redeploy after connecting so the new env vars take effect. |
| Publishing | Cron endpoint | `GET/POST /api/cron/publish`, secured by `CRON_SECRET`. See "Cron publishing" below. Leave `REDIS_URL` empty. |
| Redis / worker | — | Not needed on this path. Optional upgrade: Option A2. |

Steps:

1. **Neon**: create a project/database. Copy both connection strings:
   pooled (runtime `DATABASE_URL`) and direct (`DIRECT_URL`).
2. **Region**: `vercel.json` pins functions to `sin1` (Singapore),
   next to the Neon `ap-southeast-1` database. Do not remove this —
   the Vercel default (US East) makes every dashboard query cross
   the Pacific and the app feels very slow from Bangladesh.
3. **Vercel**: import the repo, add every env var from the checklist
   (Production), connect a Blob store (sets `BLOB_READ_WRITE_TOKEN`),
   set a generated `CRON_SECRET` (`openssl rand -hex 32`), deploy.
   **Leave the Build Command override OFF/default** — the project's
   own build (`scripts/build.mjs`) runs `prisma migrate deploy`
   against `DIRECT_URL` on Vercel, then seeds only if both
   `SEED_OWNER_EMAIL` and `SEED_OWNER_PASSWORD` are set, then builds
   Next.js. The build fails loudly if `DIRECT_URL` is missing.
   After the first successful owner login, **delete
   `SEED_OWNER_PASSWORD`** from Vercel so future deploys skip the
   seed and cannot reset the owner password.
4. **Meta app**: set `META_REDIRECT_URI=https://<domain>/api/meta/callback`
   and register the same URI in Facebook Login settings.
5. **Cron**: set up the external 5-minute scheduler below (Hobby) or
   tighten the `vercel.json` schedule (Pro).
6. Run the acceptance test at the bottom.

### Cron publishing on Vercel

Each tick publishes due destinations inline (bounded batch of 20,
oldest first) through the same exactly-once core as the worker.
Retryable Meta failures return the destination to `scheduled`; the
next tick is the retry, until max attempts marks it `failed`.
Comments/insights sync stay manual buttons — cron is publish-only.

- **Auth**: `CRON_SECRET` must be set or the endpoint returns 503.
  Callers send `Authorization: Bearer <CRON_SECRET>` (Vercel Cron
  does this automatically) or `x-cron-secret: <CRON_SECRET>`.
- **Hobby plan**: Vercel Cron runs at most daily, so `vercel.json`
  ships a daily fallback (`0 0 * * *`). For real scheduling, add a
  free external cron (e.g. cron-job.org): every 5 minutes,
  `GET https://<domain>/api/cron/publish` with header
  `Authorization: Bearer <CRON_SECRET>`. Posts then publish within
  ~5 minutes of their scheduled time.
- **Pro plan**: change the `vercel.json` schedule to `*/5 * * * *`
  and skip the external scheduler.
- A tick returns a JSON summary (`due/published/retrying/failed/…`)
  and writes a `cron_publish` JobLog row for the audit page.

Caveats: in-memory rate limits are per-instance (fine at small
scale; move to Redis before multi-instance web). Uploads pass
through a server action, so Vercel's ~4.5 MB request-body limit
applies even though app limits allow larger files — direct client
uploads to Blob are a future improvement. Webhooks need the public
Vercel domain.

## Option A2 — Vercel (web) + always-on worker + managed data

Upgrade when 5-minute cron granularity or BullMQ backoff retries
matter: same as Option A, plus a worker host and Redis. Scheduling
then enqueues delayed jobs and the worker's 60s sweep recovers
missed posts; the cron endpoint can stay as a harmless backstop
(exactly-once claim makes double-driving safe).

| Piece | Service | Notes |
|---|---|---|
| Worker | Railway / Render / Fly | Same repo, start command `npm run worker`. Must stay always-on (not serverless). |
| Redis | Upstash | Copy `REDIS_URL` (rediss://…) into web + worker env. BullMQ needs a persistent connection — Upstash works. |
| Media | Vercel Blob or Supabase Storage | Blob as in Option A, or Supabase public bucket (`SUPABASE_URL` + service-role key). Blob wins if both are set. |

## Option B — Single VPS with Docker Compose

Everything on one box (cheapest, full control):

```bash
cp .env.example .env   # fill in real values (see checklist)
docker compose up -d --build
docker compose exec app npx prisma migrate deploy
docker compose exec app npm run db:seed   # first run only; then change owner password
```

`docker-compose.yml` runs `app` (port 3000), `worker`, `postgres`, and
`redis` with named volumes. Put a reverse proxy with HTTPS in front
(Caddy/Nginx/Cloudflare Tunnel) — Meta OAuth and webhooks require a public
HTTPS domain. Back up the `postgres-data` volume regularly.

## Option C — VPS without Docker

Node 20+ and a process manager (systemd/pm2): build once, run
`npm run start` and `npm run worker` as two services, with Postgres/Redis
installed or managed. Same env checklist.

## Environment checklist

| Variable | Required | What / where to get it |
|---|---|---|
| `DATABASE_URL` | ✅ | Postgres connection string. Neon+Vercel: the **pooled** string (`-pooler` host, `?sslmode=require&pgbouncer=true`). |
| `DIRECT_URL` | migrations | Neon **non-pooled** string. Used only as `DATABASE_URL="$DIRECT_URL" npx prisma migrate deploy`; the app never reads it. |
| `AUTH_SECRET` | ✅ | `openssl rand -base64 32` |
| `AUTH_URL` | ✅ prod | Public origin, e.g. `https://app.socialshub.example` (no trailing slash). Used for invite/checkout links. |
| `TOKEN_ENCRYPTION_KEY` | ✅ | `openssl rand -base64 32` (32-byte base64). **Losing/rotating it orphans stored Meta tokens** — back it up in a password manager. |
| `META_APP_ID` / `META_APP_SECRET` | ✅ for Meta | developers.facebook.com → your app → Settings → Basic. |
| `META_REDIRECT_URI` | ✅ for Meta | `https://<domain>/api/meta/callback` — must match Facebook Login settings exactly. |
| `META_WEBHOOK_VERIFY_TOKEN` | for webhooks | Any secret string you choose; same value in Meta webhook config. |
| `CRON_SECRET` | ✅ Vercel | Shared secret for `/api/cron/publish` (`openssl rand -hex 32`). Unset = endpoint disabled (503). |
| `BLOB_READ_WRITE_TOKEN` | ✅ Vercel media | Set automatically when a Vercel Blob store is connected to the project. |
| `REDIS_URL` | worker only | `redis://…` or `rediss://…` (Upstash). **Leave empty on Vercel** — cron publishes instead; scheduling still records posts either way. |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_STORAGE_BUCKET` | media alt | Alternative to Blob: Supabase project settings + a **public** bucket. Ignored when `BLOB_READ_WRITE_TOKEN` is set. Media URLs must be public for Meta to fetch. |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | optional | AI agent. Without a key it uses labeled template drafts. Default model `gpt-4o-mini`. |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` / `STRIPE_PRICE_STARTER` / `STRIPE_PRICE_AGENCY` | optional | Billing scaffold. Without them no charge is possible; owner activates plans manually. |
| `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD` | first deploy only | Owner login created by the build-time seed. Both must be set for the seed to run; production seeding refuses default credentials. **Delete `SEED_OWNER_PASSWORD` after first login.** |

Secrets live only in the host's env settings / `.env` on the server —
never in git, never in AI chats.

## Database setup

```bash
npx prisma migrate deploy   # applies prisma/migrations/* (production-safe)
npm run db:seed             # owner + Rafiq Agency (agency plan) + 5 brands
```

On Neon, run both against the **direct** (non-pooled) string:
`DATABASE_URL="<DIRECT_URL>" npx prisma migrate deploy` (same for seed).
The deployed app itself always uses the pooled `DATABASE_URL`.

The seed is idempotent for workspace/clients/saved replies. **Change the
seeded owner password immediately** (or seed with `SEED_OWNER_PASSWORD`).

> Prisma engine downloads: if the Prisma CDN is unreachable from your
> network, set `PRISMA_ENGINES_MIRROR="https://registry.npmmirror.com/-/binary/prisma"`
> for `prisma generate` (needed in the Muse build environment).

## Webhook URLs to register

| Webhook | URL | Setup |
|---|---|---|
| Meta comments + messages | `https://<domain>/api/webhooks/meta` | Verify token = `META_WEBHOOK_VERIFY_TOKEN`; in the Meta app dashboard subscribe the Page `feed`, `messages` and `messaging_postbacks` fields + Instagram `comments` and `messages` fields. Each Page is then subscribed to the app automatically on connect/reconnect (`POST /{page-id}/subscribed_apps`, `subscribed_fields=feed,messages,messaging_postbacks`, needs `pages_manage_metadata`); for Pages connected before that existed — or after a failed attempt — click **Enable comment webhooks** next to the Page on Dashboard → Accounts. Instagram has no per-account subscription call; it relies on the app-level `comments` + `messages` fields above. Messaging needs `pages_messaging` + `instagram_manage_messages` — accounts connected before those scopes must reconnect once; replies are blocked outside Meta's 24-hour window. |
| Cron publish | `https://<domain>/api/cron/publish` | Header `Authorization: Bearer <CRON_SECRET>` (or `x-cron-secret`). Hobby: external scheduler every 5 min; `vercel.json` daily fallback. Pro: `*/5 * * * *` in `vercel.json`. |
| Stripe billing | `https://<domain>/api/webhooks/stripe` | Events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. Signing secret → `STRIPE_WEBHOOK_SECRET`. |

Health check for uptime monitors: `GET /api/health` → 200 when the DB answers.

## Meta app production checklist

1. App domains + privacy policy URL `https://<domain>/privacy`, terms
   `https://<domain>/terms`, data deletion `https://<domain>/data-deletion`
   in App Settings (replace the placeholder contact email first).
2. Facebook Login redirect URI = `META_REDIRECT_URI`.
3. Own-brand use works immediately with app roles/testers. **Public SaaS
   use needs App Review** per permission — see `docs/META_APP_REVIEW.md`.
4. Make the GitHub repo private before real client data touches it.

## Acceptance test (MVP, M1–M5 + live)

1. Log in as owner → Accounts → Connect Meta (Krishi Bazar Page +
   @krishibazar.si appear).
2. Composer: create one Krishi Bazar post with a real product image,
   FB + IG captions.
3. Calendar: batch-approve + schedule it a few minutes out.
4. Watch it publish on both platforms exactly once, with correct Bangla
   captions, without opening Facebook/Instagram (within one cron tick
   on Vercel). Check the Audit log (`cron_publish` + per-post rows).

<!-- redeploy 2026-12-16 webhook env -->
