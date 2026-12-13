import Link from "next/link";
import {
  PLAN_LABELS,
  PLAN_LIMITS,
  PLAN_ORDER,
  PLAN_PRICE_LABELS,
} from "@/lib/plans";
import { PublicFooter, PublicHeader } from "@/components/public-footer";

const FEATURES = [
  {
    title: "Multi-brand workspaces",
    body: "Agencies manage many clients in one place — each brand with its own accounts, voice, queue times, and approval flow. Full tenant isolation from day one.",
  },
  {
    title: "Facebook + Instagram, connected",
    body: "Connect Pages and Instagram Business accounts with Meta OAuth. Tokens are AES-256-GCM encrypted and never reach the browser.",
  },
  {
    title: "Composer + media library",
    body: "Write once, adapt per platform (Facebook link vs Instagram CTA + hashtags), attach media, and preview exactly how each post will look.",
  },
  {
    title: "Calendar + weekly batch approval",
    body: "Approve a whole week of posts in one sitting. Queue times (like 11 AM / 7 PM) auto-fill around already-scheduled posts.",
  },
  {
    title: "Exactly-once publishing",
    body: "A background worker publishes at the scheduled time with retries and a recovery sweep — restarts never double-post.",
  },
  {
    title: "Comments inbox + lead flags",
    body: "Facebook and Instagram comments in one inbox. Price/demo/order keywords (দাম, কত, demo…) are auto-flagged as leads; saved replies keep answers honest.",
  },
  {
    title: "Analytics + weekly report",
    body: "Reach, engagement, top posts, and a best-posting-time heatmap in your timezone — plus a one-click weekly report per brand.",
  },
  {
    title: "Ads without Ads Manager",
    body: "Boost posts and run Meta campaigns from the same dashboard. Campaigns are always created PAUSED, under a budget cap — a human activates them.",
  },
  {
    title: "AI marketing agent",
    body: "Drafts your weekly Bangla content plan, caption help, and reply suggestions. Autonomy levels 0–4, but ads, spend, and deletes always need your approval.",
  },
];

const FAQ = [
  {
    q: "Which platforms are supported?",
    a: "Facebook Pages and Instagram Business accounts today (one Meta connection covers posts, Reels, comments, insights, and ads). TikTok, YouTube, and LinkedIn adapters are planned — each needs its own API approval, so we show them as coming soon rather than pretending.",
  },
  {
    q: "Can the AI publish or spend money on its own?",
    a: "No. The agent proposes plans and drafts; a human approves them into your schedule. Ads are always created paused under a workspace budget cap, and activation requires the owner/admin to type the exact daily budget.",
  },
  {
    q: "Does it work in Bangla?",
    a: "Yes — Bangla captions, Bangla/Banglish lead detection, Asia/Dhaka scheduling, and per-brand voice profiles. সব ব্র্যান্ডের সোশ্যাল মিডিয়া, এখন এক প্ল্যাটফর্মেই।",
  },
  {
    q: "How do team seats and invites work?",
    a: "Owners/admins invite teammates by email with a role (manager, editor, designer, analyst, viewer…). You get a copyable invite link to send; seats count members plus pending invites against your plan.",
  },
  {
    q: "How do I delete my data?",
    a: "See the Data Deletion page — disconnecting an account removes its token immediately, and you can request full workspace deletion by email. We never sell your data.",
  },
];

export default function LandingPage() {
  return (
    <main className="min-h-screen">
      <PublicHeader />

      <section className="mx-auto max-w-6xl px-6 pb-16 pt-10 text-center">
        <p className="text-sm font-semibold uppercase tracking-widest text-brand-700">
          Agency-first · AI-native · Facebook + Instagram first
        </p>
        <h1 className="mx-auto mt-4 max-w-3xl text-4xl font-extrabold leading-tight sm:text-5xl">
          All your social media. One platform.
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-lg text-slate-600">
          Post creation, scheduling, comments, analytics, and ads for every brand
          you manage — in Bangla or English.
        </p>
        <p className="mt-3 text-base font-medium text-brand-800" lang="bn">
          সব ব্র্যান্ডের সোশ্যাল মিডিয়া, এখন এক প্ল্যাটফর্মেই।
        </p>
        <div className="mt-8 flex justify-center gap-3">
          <Link
            href="/register"
            className="rounded-lg bg-brand-600 px-6 py-3 font-semibold text-white hover:bg-brand-700"
          >
            Create your workspace
          </Link>
          <Link
            href="/login"
            className="rounded-lg border border-slate-300 bg-white px-6 py-3 font-semibold text-slate-700 hover:bg-slate-100"
          >
            Log in
          </Link>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-16">
        <h2 className="text-center text-2xl font-extrabold">Everything in one dashboard</h2>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="text-base font-bold">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-16">
        <h2 className="text-center text-2xl font-extrabold">Pricing</h2>
        <p className="mt-2 text-center text-sm text-slate-600">
          Start free. Upgrade when your brands outgrow the limits.
        </p>
        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          {PLAN_ORDER.map((plan) => {
            const limits = PLAN_LIMITS[plan];
            return (
              <div
                key={plan}
                className={`rounded-2xl border bg-white p-6 shadow-sm ${
                  plan === "starter" ? "border-brand-500 ring-1 ring-brand-500" : "border-slate-200"
                }`}
              >
                <h3 className="text-base font-bold">{PLAN_LABELS[plan]}</h3>
                <p className="mt-1 text-3xl font-extrabold">{PLAN_PRICE_LABELS[plan]}</p>
                <ul className="mt-4 space-y-1.5 text-sm text-slate-600">
                  <li>{limits.clients} clients/brands</li>
                  <li>{limits.accounts} connected accounts</li>
                  <li>{limits.seats} team seats</li>
                  <li>{limits.aiPerMonth} AI generations/mo</li>
                  <li>Calendar, batch approval, inbox, analytics, ads</li>
                </ul>
                <Link
                  href="/register"
                  className="mt-5 block rounded-lg bg-brand-600 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-brand-700"
                >
                  Start with {PLAN_LABELS[plan]}
                </Link>
              </div>
            );
          })}
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-6 pb-20">
        <h2 className="text-center text-2xl font-extrabold">Frequently asked questions</h2>
        <div className="mt-8 space-y-4">
          {FAQ.map((item) => (
            <div key={item.q} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="text-base font-bold">{item.q}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.a}</p>
            </div>
          ))}
        </div>
      </section>

      <PublicFooter />
    </main>
  );
}
