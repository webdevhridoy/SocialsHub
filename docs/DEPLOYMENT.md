# SocialsHub — Deployment Guide (M10)

SocialsHub is a modular monolith with **two processes**:

1. **Web app** — Next.js (`npm run build && npm run start`)
2. **Worker** — BullMQ publishing worker (`npm run worker`), needs Redis

Plus **PostgreSQL** (required) and **Supabase Storage** (media; without it
uploads fall back to local disk — dev only).

> **First live test needs the owner:** a Postgres database and a Meta app
> are account-bound; Muse cannot create them. Budget ~10 minutes with
> click-by-click guidance, then run the acceptance test at the bottom.

## Option A — Vercel (web) + Railway/Render (worker) + managed data

Good default: no server to maintain.

| Piece | Service | Notes |
|---|---|---|
| Web app | Vercel | Import the GitHub repo; framework preset Next.js. Set all env vars below. |
| Worker | Railway / Render / Fly | Same repo, start command `npm run worker`. Must stay always-on (not serverless). |
| Postgres | Supabase or Neon | Copy the pooled `DATABASE_URL`. Supabase also gives Storage. |
| Redis | Upstash | Copy `REDIS_URL` (rediss://…). BullMQ needs a persistent connection — Upstash works. |
| Media | Supabase Storage | Public bucket (default name `media`); set `SUPABASE_URL` + service-role key. |

Caveats: in-memory rate limits are per-instance (fine at small scale; move
to Redis before multi-instance web). Webhooks need the public Vercel domain.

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
| `DATABASE_URL` | ✅ | Postgres connection string (Supabase/Neon/local). |
| `AUTH_SECRET` | ✅ | `openssl rand -base64 32` |
| `AUTH_URL` | ✅ prod | Public origin, e.g. `https://app.socialshub.example` (no trailing slash). Used for invite/checkout links. |
| `TOKEN_ENCRYPTION_KEY` | ✅ | `openssl rand -base64 32` (32-byte base64). **Losing/rotating it orphans stored Meta tokens** — back it up in a password manager. |
| `META_APP_ID` / `META_APP_SECRET` | ✅ for Meta | developers.facebook.com → your app → Settings → Basic. |
| `META_REDIRECT_URI` | ✅ for Meta | `https://<domain>/api/meta/callback` — must match Facebook Login settings exactly. |
| `META_WEBHOOK_VERIFY_TOKEN` | for webhooks | Any secret string you choose; same value in Meta webhook config. |
| `REDIS_URL` | ✅ worker | `redis://…` or `rediss://…` (Upstash). Without it, scheduling still records posts and the worker sweep publishes once Redis is back. |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_STORAGE_BUCKET` | media | Supabase project settings + a **public** bucket. Media URLs must be public for Meta to fetch. |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | optional | AI agent. Without a key it uses labeled template drafts. Default model `gpt-4o-mini`. |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` / `STRIPE_PRICE_STARTER` / `STRIPE_PRICE_AGENCY` | optional | Billing scaffold. Without them no charge is possible; owner activates plans manually. |
| `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD` | seed only | Override the dev owner login before seeding production. |

Secrets live only in the host's env settings / `.env` on the server —
never in git, never in AI chats.

## Database setup

```bash
npx prisma migrate deploy   # applies prisma/migrations/* (production-safe)
npm run db:seed             # owner + Rafiq Agency (agency plan) + 5 brands
```

The seed is idempotent for workspace/clients/saved replies. **Change the
seeded owner password immediately** (or seed with `SEED_OWNER_PASSWORD`).

> Prisma engine downloads: if the Prisma CDN is unreachable from your
> network, set `PRISMA_ENGINES_MIRROR="https://registry.npmmirror.com/-/binary/prisma"`
> for `prisma generate` (needed in the Muse build environment).

## Webhook URLs to register

| Webhook | URL | Setup |
|---|---|---|
| Meta comments | `https://<domain>/api/webhooks/meta` | Verify token = `META_WEBHOOK_VERIFY_TOKEN`; subscribe Page `feed` + Instagram `comments`; subscribe each Page via `POST /{page-id}/subscribed_apps`. |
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
   captions, without opening Facebook/Instagram. Check the Audit log.
