// Build entrypoint (package.json "build").
//
// On Vercel: apply migrations against DIRECT_URL (Neon non-pooled;
// migrations must not run through the pooler), seed only when both
// SEED_OWNER_EMAIL and SEED_OWNER_PASSWORD are set, then build.
// This removes any need for a manual Vercel Build Command override —
// leave that setting OFF/default in the Vercel project.
//
// Locally / Docker (no VERCEL env): just `next build`, unchanged.
// Secret values are never logged.
import { spawnSync } from "node:child_process";

function run(label, args, env = process.env) {
  console.log(`[build] ${label}`);
  const result = spawnSync("npx", args, { stdio: "inherit", env });
  if (result.error) {
    console.error(`[build] ${label} failed to start:`, result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[build] ${label} failed (exit ${result.status}).`);
    process.exit(result.status ?? 1);
  }
}

if (process.env.VERCEL) {
  const directUrl = process.env.DIRECT_URL;
  if (!directUrl) {
    console.error(
      "[build] DIRECT_URL is not set. On Vercel it must be the Neon " +
        "non-pooled connection string so migrations can run. " +
        "Set it in Vercel project env vars (never in chat/git) and redeploy.",
    );
    process.exit(1);
  }
  const directEnv = { ...process.env, DATABASE_URL: directUrl };
  run("prisma migrate deploy (DIRECT_URL)", ["prisma", "migrate", "deploy"], directEnv);
  if (process.env.SEED_OWNER_EMAIL && process.env.SEED_OWNER_PASSWORD) {
    run("prisma db seed (SEED_OWNER_* set)", ["prisma", "db", "seed"], directEnv);
  } else {
    console.log("[build] Skipping seed: SEED_OWNER_EMAIL/SEED_OWNER_PASSWORD not both set.");
  }
}

run("next build", ["next", "build"]);
