import Link from "next/link";

/** Shared footer for public pages (landing + legal, M10). */
export function PublicFooter() {
  return (
    <footer className="border-t border-slate-200 py-8">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-3 px-6 text-center text-sm text-slate-500">
        <p>
          SocialsHub — built for agencies, businesses, and creators in Bangladesh
          and beyond. <span lang="bn">সব ব্র্যান্ড, এক ড্যাশবোর্ড।</span>
        </p>
        <nav className="flex flex-wrap justify-center gap-x-5 gap-y-1 font-medium">
          <Link href="/" className="hover:text-brand-700">Home</Link>
          <Link href="/privacy" className="hover:text-brand-700">Privacy Policy</Link>
          <Link href="/terms" className="hover:text-brand-700">Terms of Service</Link>
          <Link href="/data-deletion" className="hover:text-brand-700">Data Deletion</Link>
          <Link href="/login" className="hover:text-brand-700">Log in</Link>
          <Link href="/register" className="hover:text-brand-700">Get started</Link>
        </nav>
      </div>
    </footer>
  );
}

export function PublicHeader() {
  return (
    <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
      <Link href="/" className="flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-lg font-extrabold text-white">
          S
        </span>
        <span className="text-lg font-bold">SocialsHub</span>
      </Link>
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
  );
}
