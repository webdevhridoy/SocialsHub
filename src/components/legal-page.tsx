import type { ReactNode } from "react";
import { PublicFooter, PublicHeader } from "@/components/public-footer";

/** Shared shell for /privacy, /terms, /data-deletion (M10). */
export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen">
      <PublicHeader />
      <article className="mx-auto max-w-3xl px-6 pb-20 pt-6">
        <h1 className="text-3xl font-extrabold">{title}</h1>
        <p className="mt-2 text-sm text-slate-500">Last updated: {updated}</p>
        <div className="mt-8 space-y-6 text-[15px] leading-relaxed text-slate-700 [&_h2]:text-lg [&_h2]:font-bold [&_h2]:text-slate-900 [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1.5">
          {children}
        </div>
      </article>
      <PublicFooter />
    </main>
  );
}

/** Placeholder contact — replace with the real support address before launch. */
export const CONTACT_EMAIL = "support@socialshub.example";
