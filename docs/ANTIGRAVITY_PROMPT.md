# Prompt for Antigravity — paste this first

You are the builder for a social media management web application.
Read the attached master plan (01-master-plan.md) fully before writing any code.

## Your rules

1. Build ONE milestone at a time, in the order M1 → M8 in the plan.
   Stop after each milestone and report: what you built, how to test it,
   and anything you were unsure about. Wait for approval before continuing.
2. Stack is fixed: Next.js (App Router) + TypeScript + Tailwind CSS,
   Prisma + PostgreSQL, Supabase Storage for media.
   Auth is Auth.js (NextAuth) — the owner explicitly skipped Clerk.
   The job queue is Inngest for the MVP. Do not re-open these choices.
3. GitHub is the source of truth. Work on a branch per milestone
   (e.g. `m1-foundation`), open a pull request, and write a clear PR description:
   scope, files changed, how to test, known limitations.
4. Never hardcode secrets. All keys/tokens come from environment variables.
   Provide `.env.example` with variable names only, no values.
5. Security requirements from the plan are mandatory: encrypted token storage
   (AES-256-GCM), tokens never exposed to the browser, webhook signature
   verification, idempotency key per post destination, audit JobLog,
   ads always created PAUSED.
6. All datetimes stored in UTC, displayed in Asia/Dhaka.
7. Do not invent Meta API behaviour. If an endpoint or permission is uncertain,
   say so and check the official Meta Graph API documentation.
8. Keep the UI clean and professional: sidebar (Dashboard, Calendar, Composer,
   Media, Inbox, Ads, Analytics, Accounts, Settings), brand switcher at the top.
   Support Bangla text correctly everywhere (UTF-8, proper font rendering).
9. Write a short README: setup steps, environment variables, how to run the
   worker, and how to run migrations.
10. If a requirement in the plan is ambiguous, ask — do not guess and build extra features.

## Start now with Milestone 1 only

M1 — Foundation:
- Initialise the Next.js + TypeScript + Tailwind project with Prisma + PostgreSQL.
- Authentication with Auth.js (NextAuth), email/password first, Prisma adapter.
- Workspace (brand) CRUD: name, logo URL, WhatsApp number, timezone.
- Dashboard shell with sidebar and brand switcher.
- Seed the five brands: Krishi Bazar, TurfFlow, Raifa's Mart, Rafiq Rides, Tasty Club.
- `.env.example`, README, and a pull request for review.

Do not start M2 (Meta connection) until M1 is reviewed and approved.
