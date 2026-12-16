"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-[18px] w-[18px] shrink-0"
      aria-hidden
    >
      {children}
    </svg>
  );
}

const ICONS: Record<string, ReactNode> = {
  home: (
    <Icon>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V21h14V9.5" />
    </Icon>
  ),
  clients: (
    <Icon>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5" />
      <path d="M16 5.2a3.5 3.5 0 0 1 0 5.9M17.8 15.3c2 .7 3.3 2.3 3.8 4.7" />
    </Icon>
  ),
  calendar: (
    <Icon>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </Icon>
  ),
  composer: (
    <Icon>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </Icon>
  ),
  media: (
    <Icon>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="8.5" cy="10" r="1.5" />
      <path d="m21 15-4.5-4.5L6 21" />
    </Icon>
  ),
  inbox: (
    <Icon>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
    </Icon>
  ),
  ads: (
    <Icon>
      <path d="m3 11 18-7-4 16-5.5-5.5L3 11Z" />
      <path d="M11.5 14.5 21 4" />
    </Icon>
  ),
  analytics: (
    <Icon>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </Icon>
  ),
  agent: (
    <Icon>
      <path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4Z" />
      <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9Z" />
    </Icon>
  ),
  accounts: (
    <Icon>
      <path d="M10 14a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
      <path d="M14 10a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
    </Icon>
  ),
  team: (
    <Icon>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c.9-4 4-6 8-6s7.1 2 8 6" />
    </Icon>
  ),
  billing: (
    <Icon>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M2 10h20" />
    </Icon>
  ),
  audit: (
    <Icon>
      <path d="M3 12h4l3 8 4-16 3 8h4" />
    </Icon>
  ),
  settings: (
    <Icon>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.51 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.24.6.86 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
    </Icon>
  ),
};

const SECTIONS: Array<{
  title: string;
  items: Array<{ href: string; label: string; icon: string }>;
}> = [
  {
    title: "",
    items: [{ href: "/dashboard", label: "Dashboard", icon: "home" }],
  },
  {
    title: "Your tools",
    items: [
      { href: "/dashboard/clients", label: "Clients", icon: "clients" },
      { href: "/dashboard/calendar", label: "Calendar", icon: "calendar" },
      { href: "/dashboard/composer", label: "Composer", icon: "composer" },
      { href: "/dashboard/media", label: "Media", icon: "media" },
      { href: "/dashboard/inbox", label: "Inbox", icon: "inbox" },
      { href: "/dashboard/ads", label: "Ads", icon: "ads" },
    ],
  },
  {
    title: "Reports",
    items: [
      { href: "/dashboard/analytics", label: "Analytics", icon: "analytics" },
      { href: "/dashboard/agent", label: "AI Agent", icon: "agent" },
    ],
  },
  {
    title: "System",
    items: [
      { href: "/dashboard/accounts", label: "Accounts", icon: "accounts" },
      { href: "/dashboard/team", label: "Team", icon: "team" },
      { href: "/dashboard/billing", label: "Billing", icon: "billing" },
      { href: "/dashboard/audit", label: "Audit log", icon: "audit" },
      { href: "/dashboard/settings", label: "Settings", icon: "settings" },
    ],
  },
];

export function SidebarNav({ onNavigate, switcher }: { onNavigate?: () => void; switcher?: ReactNode }) {
  const pathname = usePathname();
  return (
    <nav className="mt-2">
      {SECTIONS.map((section, sectionIndex) => (
        <div key={section.title || "main"} className="mt-5 first:mt-1">
          {section.title ? (
            <p className="px-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400/90">
              {section.title}
            </p>
          ) : null}
          <div className="mt-1.5 space-y-0.5">
            {section.items.map((item) => {
              const active =
                item.href === "/dashboard"
                  ? pathname === "/dashboard"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-[10px] px-3 py-[7px] text-[14px] transition ${
                    active
                      ? "bg-gradient-to-r from-blue-600 to-blue-500 font-semibold text-white shadow-[0_8px_20px_-8px_rgba(37,99,235,0.9)]"
                      : "font-medium text-slate-300 hover:bg-white/[0.06] hover:text-white"
                  }`}
                >
                  <span className={active ? "text-white" : "text-slate-400"}>
                    {ICONS[item.icon]}
                  </span>
                  {item.label}
                </Link>
              );
            })}
          </div>
          {sectionIndex === 0 && switcher ? <div className="mt-6">{switcher}</div> : null}
        </div>
      ))}
    </nav>
  );
}
