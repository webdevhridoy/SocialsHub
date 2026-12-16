"use client";

import { useMemo, useState } from "react";
import { createBoostAction } from "@/lib/actions/ads-actions";
import {
  AD_OBJECTIVES,
  OBJECTIVE_LABELS,
  formatBDT,
  maxSpendMinor,
  parseBDTToMinor,
} from "@/lib/ads";
import { Button, Input, Label } from "@/components/ui/primitives";

export interface BoostDestinationOption {
  id: string;
  label: string;
}
export interface BoostAdAccountOption {
  id: string;
  label: string;
}

/**
 * Boost-post form (M8). The review summary is always visible and
 * always says PAUSED + maximum possible spend before anything is
 * created. Server re-validates everything (including the cap).
 */
export function BoostForm({
  clientId,
  capMinor,
  destinations,
  adAccounts,
  initialDestinationId,
}: {
  clientId: string;
  capMinor: number;
  destinations: BoostDestinationOption[];
  adAccounts: BoostAdAccountOption[];
  initialDestinationId?: string;
}) {
  const [dailyBudget, setDailyBudget] = useState("500");
  const [durationDays, setDurationDays] = useState(7);

  const dailyMinor = parseBDTToMinor(dailyBudget);
  const overCap = dailyMinor !== null && dailyMinor > capMinor;
  const maxSpend = useMemo(
    () =>
      dailyMinor !== null && durationDays >= 1 && durationDays <= 90
        ? maxSpendMinor(dailyMinor, durationDays)
        : null,
    [dailyMinor, durationDays],
  );

  const selectClass =
    "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

  return (
    <form action={createBoostAction} className="space-y-4">
      <input type="hidden" name="clientId" value={clientId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="destinationId">Published post to boost</Label>
          <select
            id="destinationId"
            name="destinationId"
            required
            className={selectClass}
            defaultValue={
              initialDestinationId && destinations.some((d) => d.id === initialDestinationId)
                ? initialDestinationId
                : destinations[0]?.id
            }
          >
            {destinations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="adAccountId">Ad account</Label>
          <select id="adAccountId" name="adAccountId" required className={selectClass}>
            {adAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="objective">Objective</Label>
          <select
            id="objective"
            name="objective"
            defaultValue="OUTCOME_ENGAGEMENT"
            className={selectClass}
          >
            {AD_OBJECTIVES.map((objective) => (
              <option key={objective} value={objective}>
                {OBJECTIVE_LABELS[objective]}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-500">
            Engagement is the standard boost. Leads/Sales may need a lead form
            or pixel on the ad account — Meta will reject creation (still
            PAUSED) if they are missing.
          </p>
        </div>
        <div>
          <Label htmlFor="name">Campaign name (optional)</Label>
          <Input id="name" name="name" placeholder="Auto: brand boost — post title" />
        </div>
        <div>
          <Label htmlFor="dailyBudget">
            Daily budget (BDT) — workspace cap {formatBDT(capMinor)}/day
          </Label>
          <Input
            id="dailyBudget"
            name="dailyBudget"
            inputMode="decimal"
            required
            value={dailyBudget}
            onChange={(e) => setDailyBudget(e.target.value)}
          />
          {overCap ? (
            <p className="mt-1 text-xs font-semibold text-red-600">
              Over the workspace cap — the server will reject this. Only the
              owner can raise the cap.
            </p>
          ) : null}
        </div>
        <div>
          <Label htmlFor="durationDays">Duration (days, 1–90)</Label>
          <Input
            id="durationDays"
            name="durationDays"
            type="number"
            min={1}
            max={90}
            required
            value={durationDays}
            onChange={(e) => setDurationDays(Number(e.target.value))}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="ageMin">Age from</Label>
            <Input id="ageMin" name="ageMin" type="number" min={13} max={65} defaultValue={18} required />
          </div>
          <div>
            <Label htmlFor="ageMax">Age to (65 = 65+)</Label>
            <Input id="ageMax" name="ageMax" type="number" min={13} max={65} defaultValue={65} required />
          </div>
        </div>
        <div>
          <Label htmlFor="gender">Gender</Label>
          <select id="gender" name="gender" defaultValue="all" className={selectClass}>
            <option value="all">All</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
          </select>
        </div>
        <div>
          <Label htmlFor="countries">Countries (ISO codes, comma separated)</Label>
          <Input id="countries" name="countries" defaultValue="BD" required />
        </div>
        <div>
          <Label htmlFor="interests">Interests (optional, id:name, comma separated)</Label>
          <Input id="interests" name="interests" placeholder="6003139266461:Agriculture" />
        </div>
      </div>

      <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <p className="font-bold">Review — created PAUSED, spends ৳0</p>
        <p className="mt-1">
          This creates the campaign, ad set and ad on Meta with status{" "}
          <strong>PAUSED</strong>.{" "}
          {dailyMinor !== null && maxSpend !== null ? (
            <>
              If an owner/admin later activates it: {formatBDT(dailyMinor)}/day
              × {durationDays} day(s) = maximum possible spend{" "}
              <strong>{formatBDT(maxSpend)}</strong>.
            </>
          ) : (
            "Enter a valid daily budget and duration to see the maximum possible spend."
          )}{" "}
          Activation is a separate owner/admin step with budget confirmation.
        </p>
      </div>

      <Button type="submit" disabled={overCap || dailyMinor === null}>
        Create PAUSED campaign
      </Button>
    </form>
  );
}
