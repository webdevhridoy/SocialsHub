import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SocialsHub — Social media, one platform",
  description:
    "Agency-first social media management: post creation, scheduling, ads, analytics and an AI marketing agent that executes approved tasks.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      {/* suppressHydrationWarning: browser extensions (e.g. Grammarly) inject
          attributes on <body> before React hydrates, which otherwise triggers
          a harmless hydration-mismatch console error. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
