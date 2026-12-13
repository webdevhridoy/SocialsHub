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
      <body>{children}</body>
    </html>
  );
}
