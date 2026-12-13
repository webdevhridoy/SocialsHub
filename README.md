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
- Supabase Storage for media (M3)
- BullMQ + Redis for scheduled publishing / background jobs (M4)

## Status: M1 — Foundation

Implemented: landing page, register/login, protected dashboard shell with
sidebar, workspace + client switcher, clients list with create/edit and brand
profiles, workspace settings with team list, tenant isolation enforced
server-side on every query/mutation. Calendar, Composer, Media, Inbox, Ads,
Analytics and Accounts are honest "coming in Mx" placeholders.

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
- [Antigravity prompt](docs/ANTIGRAVITY_PROMPT.md) — builder instructions
- [ChatGPT review prompt](docs/CHATGPT_REVIEW_PROMPT.md) — reviewer instructions
