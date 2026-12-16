import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" }) {
  const base =
    "inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-brand-200 disabled:cursor-not-allowed disabled:opacity-60";
  const styles =
    variant === "primary"
      ? "bg-brand-600 text-white shadow-sm hover:bg-brand-700 active:bg-brand-800"
      : "border border-slate-200 bg-white text-slate-700 shadow-sm hover:border-slate-300 hover:bg-slate-50";
  return <button className={`${base} ${styles} ${className}`} {...props} />;
}

const fieldClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-brand-400 focus:ring-2 focus:ring-brand-100";

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${fieldClass} ${className}`} {...props} />;
}

export function Textarea({ className = "", ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${fieldClass} ${className}`} {...props} />;
}

export function Label({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium text-slate-700">
      {children}
    </label>
  );
}

export function Card({ children, className = "", id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <div id={id} className={`rounded-2xl border border-slate-200/80 bg-white p-5 shadow-card ${className}`}>
      {children}
    </div>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
      {message}
    </p>
  );
}

/** Small pill badge. Tone maps to soft tinted backgrounds like the reference UI. */
export function Badge({
  children,
  tone = "slate",
  className = "",
}: {
  children: ReactNode;
  tone?: "slate" | "blue" | "green" | "amber" | "red" | "pink" | "purple";
  className?: string;
}) {
  const tones: Record<string, string> = {
    slate: "bg-slate-100 text-slate-600",
    blue: "bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-100",
    green: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-100",
    amber: "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-100",
    red: "bg-red-50 text-red-700 ring-1 ring-inset ring-red-100",
    pink: "bg-pink-50 text-pink-700 ring-1 ring-inset ring-pink-100",
    purple: "bg-purple-50 text-purple-700 ring-1 ring-inset ring-purple-100",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

const PLATFORM_STYLES: Record<string, { label: string; classes: string; dot: string }> = {
  facebook: { label: "Facebook", classes: "bg-blue-50 text-blue-700 ring-blue-100", dot: "bg-blue-600" },
  instagram: { label: "Instagram", classes: "bg-pink-50 text-pink-700 ring-pink-100", dot: "bg-pink-500" },
  youtube: { label: "YouTube", classes: "bg-red-50 text-red-700 ring-red-100", dot: "bg-red-600" },
  tiktok: { label: "TikTok", classes: "bg-slate-100 text-slate-800 ring-slate-200", dot: "bg-slate-900" },
  threads: { label: "Threads", classes: "bg-slate-100 text-slate-800 ring-slate-200", dot: "bg-slate-900" },
  linkedin: { label: "LinkedIn", classes: "bg-sky-50 text-sky-700 ring-sky-100", dot: "bg-sky-700" },
};

/** Platform-coloured badge (Facebook blue, Instagram pink, …). */
export function PlatformBadge({ platform, className = "" }: { platform: string; className?: string }) {
  const style = PLATFORM_STYLES[platform.toLowerCase()] ?? {
    label: platform,
    classes: "bg-slate-100 text-slate-600 ring-slate-200",
    dot: "bg-slate-400",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ring-1 ring-inset ${style.classes} ${className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} aria-hidden />
      {style.label}
    </span>
  );
}

/** Stat card: small grey label, big number, optional sub-line and top-right icon. */
export function StatCard({
  label,
  value,
  sub,
  icon,
  accent = "bg-brand-50 text-brand-600",
  className = "",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  accent?: string;
  className?: string;
}) {
  return (
    <Card className={`transition hover:shadow-card-hover ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] font-medium text-slate-500">{label}</p>
        {icon ? (
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${accent}`}
            aria-hidden
          >
            {icon}
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-[28px] font-extrabold leading-tight tracking-tight text-slate-900">
        {value}
      </p>
      {sub ? <div className="mt-1 text-[13px] text-slate-500">{sub}</div> : null}
    </Card>
  );
}

/** Page title + muted subtitle row used across dashboard pages. */
export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[22px] font-extrabold tracking-tight text-slate-900 sm:text-2xl">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
