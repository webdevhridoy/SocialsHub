import { Card } from "@/components/ui/primitives";

export function ComingSoon({ title, milestone, description }: { title: string; milestone: string; description: string }) {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
      <Card>
        <p className="text-sm font-semibold uppercase tracking-wide text-brand-700">
          Coming in {milestone}
        </p>
        <p className="mt-2 max-w-2xl text-sm text-slate-600">{description}</p>
        <p className="mt-3 text-sm text-slate-500">
          This page is an honest placeholder for M1 — no fake data is shown here.
        </p>
      </Card>
    </div>
  );
}
