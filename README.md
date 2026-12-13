# SocialsHub

Agency-first, AI-native social media management SaaS: post creation,
scheduling, publishing, comments, analytics, ads, and an AI marketing
agent that executes approved tasks. For agencies, businesses, and creators.

First brands: Krishi Bazar, TurfFlow, Raifa's Mart, Rafiq Rides, Tasty Club.
First platforms: Facebook Pages + Instagram Business (Meta).

## Stack

- Next.js (App Router) + TypeScript + Tailwind CSS
- Prisma + PostgreSQL
- Auth.js (NextAuth)
- Supabase Storage for media
- BullMQ + Redis for scheduled publishing / background jobs

## How this project is built

| Role | Who |
|---|---|
| Builder | Antigravity — implements one milestone at a time, opens a PR |
| Reviewer | ChatGPT — reviews the plan and each PR diff |
| Product / operations / testing | Muse — specs, Meta setup, content, live verification |
| Owner / final approval | Rafiqul Islam |

GitHub is the single source of truth. Secrets never go in this repo or in AI chats.

## Docs

- [Master plan](docs/MASTER_PLAN.md) — scope, data model, security rules, milestones M1–M8
- [Antigravity prompt](docs/ANTIGRAVITY_PROMPT.md) — builder instructions, start with M1 only
- [ChatGPT review prompt](docs/CHATGPT_REVIEW_PROMPT.md) — reviewer instructions

## Status

Planning complete. Next: Milestone 1 — foundation, Auth.js login,
brand workspaces, dashboard shell.

## Setup (after M1 lands)

```bash
cp .env.example .env   # fill in your own values, never commit .env
npm install
npx prisma migrate dev
npm run dev
```
