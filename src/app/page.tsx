import Link from "next/link";

const FEATURES = [
  {
    title: "Multi-brand workspaces",
    body: "Agencies manage many clients in one place — each brand with its own accounts, voice, and approval flow. Full tenant isolation from day one.",
  },
  {
    title: "Create, schedule, publish",
    body: "Write once, adapt per platform (Facebook link vs Instagram CTA + hashtags), approve a week of posts in one screen, and publish automatically.",
  },
  {
    title: "Ads without Ads Manager",
    body: "Boost posts and run Meta campaigns from the same dashboard. Campaigns are always created paused — a human activates them.",
  },
  {
    title: "AI marketing agent",
    body: "Plans, creates, and analyzes — then executes only what you approved, within spend limits you set, with a full audit log.",
  },
];

export default function LandingPage() {
  return (
    <main className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-lg font-extrabold text-white">
            S
          </span>
          <span className="text-lg font-bold">SocialsHub</span>
        </div>
        <nav className="flex items-center gap-3 text-sm font-medium">
          <Link href="/login" className="rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-100">
            Log in
          </Link>
          <Link
            href="/register"
            className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700"
          >
            Get started
          </Link>
        </nav>
      </header>

      <section className="mx-auto max-w-6xl px-6 pb-16 pt-10 text-center">
        <p className="text-sm font-semibold uppercase tracking-widest text-brand-700">
          Agency-first · AI-native · Facebook + Instagram first
        </p>
        <h1 className="mx-auto mt-4 max-w-3xl text-4xl font-extrabold leading-tight sm:text-5xl">
          All your social media. One platform.
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-lg text-slate-600">
          Post creation, scheduling, comments, analytics, and ads for every brand you
          manage — in Bangla or English.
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

      <section className="mx-auto grid max-w-6xl gap-4 px-6 pb-20 sm:grid-cols-2">
        {FEATURES.map((f) => (
          <div key={f.title} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-bold">{f.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.body}</p>
          </div>
        ))}
      </section>

      <footer className="border-t border-slate-200 py-6 text-center text-sm text-slate-500">
        SocialsHub — built for agencies, businesses, and creators in Bangladesh and beyond.
      </footer>
    </main>
  );
}
