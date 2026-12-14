/**
 * Ads domain logic (M8) — pure, no DB/network. Covered by
 * scripts/test-ads.ts.
 *
 * SAFETY-FIRST hard rules enforced here:
 * - Every Meta create payload (campaign, ad set, ad) carries
 *   status: "PAUSED". There is no parameter to change that, and
 *   assertPausedPayload() throws if a payload ever says otherwise.
 *   Activation is a separate, explicit owner/admin action
 *   (src/lib/actions/ads-actions.ts) — nothing here can activate.
 * - Daily budget is validated against the workspace cap
 *   (Workspace.maxDailyAdBudgetMinor, default 500000 = ৳5,000/day)
 *   before any payload is built.
 * - Money is always integer minor units (poisha/cents) end to end;
 *   BDT display/parse helpers are the only conversion points.
 */

export const AD_OBJECTIVES = [
  "OUTCOME_ENGAGEMENT",
  "OUTCOME_TRAFFIC",
  "OUTCOME_AWARENESS",
  "OUTCOME_LEADS",
  "OUTCOME_SALES",
] as const;
export type AdObjective = (typeof AD_OBJECTIVES)[number];

export const OBJECTIVE_LABELS: Record<AdObjective, string> = {
  OUTCOME_ENGAGEMENT: "Engagement (boost post)",
  OUTCOME_TRAFFIC: "Traffic (link clicks)",
  OUTCOME_AWARENESS: "Awareness (reach)",
  OUTCOME_LEADS: "Leads",
  OUTCOME_SALES: "Sales (conversions)",
};

/** Default optimization goal per objective (Meta Marketing API). */
export function optimizationGoalForObjective(objective: AdObjective): string {
  switch (objective) {
    case "OUTCOME_ENGAGEMENT":
      return "POST_ENGAGEMENT";
    case "OUTCOME_TRAFFIC":
      return "LINK_CLICKS";
    case "OUTCOME_AWARENESS":
      return "REACH";
    case "OUTCOME_LEADS":
      return "LEAD_GENERATION";
    case "OUTCOME_SALES":
      return "OFFSITE_CONVERSIONS";
  }
}

/** Meta special ad categories (must be declared when they apply). */
export const SPECIAL_AD_CATEGORIES = [
  "HOUSING",
  "EMPLOYMENT",
  "CREDIT",
  "ISSUES_ELECTIONS_POLITICS",
  "ONLINE_GAMBLING_AND_GAMING",
  "FINANCIAL_PRODUCTS_SERVICES",
] as const;

export interface AdInterest {
  id: string;
  name: string;
}

export interface BoostInput {
  name: string;
  objective: string;
  dailyBudgetMinor: number;
  durationDays: number;
  ageMin: number;
  ageMax: number;
  /** Meta gender codes: 1 = male, 2 = female. Empty/omitted = all. */
  genders?: number[];
  /** ISO 3166-1 alpha-2 codes. Defaults to ["BD"]. */
  countries?: string[];
  interests?: AdInterest[];
  specialAdCategories?: string[];
}

export interface BoostValidation {
  ok: boolean;
  errors: string[];
}

/**
 * Validate a boost/campaign request against the workspace daily cap.
 * Returns every problem found (never throws) so the UI can list them.
 */
export function validateBoostInput(
  input: BoostInput,
  capMinor: number,
): BoostValidation {
  const errors: string[] = [];

  if (!input.name?.trim()) errors.push("Campaign name is required.");
  if (input.name && input.name.trim().length > 100) {
    errors.push("Campaign name must be 100 characters or less.");
  }
  if (!(AD_OBJECTIVES as readonly string[]).includes(input.objective)) {
    errors.push(
      `Objective must be one of: ${AD_OBJECTIVES.join(", ")}.`,
    );
  }
  if (!Number.isInteger(capMinor) || capMinor <= 0) {
    errors.push("Workspace daily budget cap is not configured correctly.");
  }
  if (!Number.isInteger(input.dailyBudgetMinor) || input.dailyBudgetMinor <= 0) {
    errors.push("Daily budget must be a positive amount.");
  } else if (Number.isInteger(capMinor) && capMinor > 0 && input.dailyBudgetMinor > capMinor) {
    errors.push(
      `Daily budget ${formatBDT(input.dailyBudgetMinor)} exceeds the workspace cap of ${formatBDT(capMinor)}/day. Only the owner can raise the cap.`,
    );
  }
  if (
    !Number.isInteger(input.durationDays) ||
    input.durationDays < 1 ||
    input.durationDays > 90
  ) {
    errors.push("Duration must be between 1 and 90 days.");
  }
  if (!Number.isInteger(input.ageMin) || input.ageMin < 13 || input.ageMin > 65) {
    errors.push("Minimum age must be between 13 and 65.");
  }
  if (!Number.isInteger(input.ageMax) || input.ageMax < 13 || input.ageMax > 65) {
    errors.push("Maximum age must be between 13 and 65 (65 = 65+).");
  }
  if (
    Number.isInteger(input.ageMin) &&
    Number.isInteger(input.ageMax) &&
    input.ageMin > input.ageMax
  ) {
    errors.push("Minimum age cannot be greater than maximum age.");
  }
  for (const gender of input.genders ?? []) {
    if (gender !== 1 && gender !== 2) {
      errors.push("Genders must use Meta codes 1 (male) and/or 2 (female).");
      break;
    }
  }
  const countries = input.countries ?? ["BD"];
  if (countries.length === 0) {
    errors.push("Select at least one target country.");
  }
  for (const country of countries) {
    if (!/^[A-Z]{2}$/.test(country)) {
      errors.push(`Country "${country}" is not a valid ISO code (e.g. BD).`);
      break;
    }
  }
  for (const interest of input.interests ?? []) {
    if (!/^\d+$/.test(interest.id) || !interest.name?.trim()) {
      errors.push("Each interest needs a numeric Meta id and a name.");
      break;
    }
  }
  for (const category of input.specialAdCategories ?? []) {
    if (!(SPECIAL_AD_CATEGORIES as readonly string[]).includes(category)) {
      errors.push(`Unknown special ad category "${category}".`);
      break;
    }
  }

  return { ok: errors.length === 0, errors };
}

/** Meta targeting spec for the ad set. Defaults: Bangladesh, all genders. */
export function buildTargetingSpec(input: {
  ageMin: number;
  ageMax: number;
  genders?: number[];
  countries?: string[];
  interests?: AdInterest[];
}): Record<string, unknown> {
  const targeting: Record<string, unknown> = {
    geo_locations: {
      countries: input.countries?.length ? input.countries : ["BD"],
    },
    age_min: input.ageMin,
    age_max: input.ageMax,
  };
  const genders = [...new Set(input.genders ?? [])].filter(
    (g) => g === 1 || g === 2,
  );
  // Both genders selected == no restriction; omit the field entirely.
  if (genders.length === 1) targeting.genders = genders;
  if (input.interests?.length) {
    targeting.flexible_spec = [
      {
        interests: input.interests.map((interest) => ({
          id: interest.id,
          name: interest.name,
        })),
      },
    ];
  }
  return targeting;
}

/**
 * Hard safety assertion: a create payload must be PAUSED. Called by
 * every payload builder below and again in meta-ads.ts right before
 * the HTTP request, so no code path can create a live ad entity.
 */
export function assertPausedPayload(payload: Record<string, unknown>): void {
  if (payload.status !== "PAUSED") {
    throw new Error(
      `SAFETY: refusing to create ad entity with status ${String(payload.status)} — everything must be created PAUSED.`,
    );
  }
}

export function buildCampaignPayload(input: {
  name: string;
  objective: AdObjective;
  specialAdCategories?: string[];
}): Record<string, string> {
  const payload: Record<string, string> = {
    name: input.name.trim(),
    objective: input.objective,
    status: "PAUSED", // hard rule — never parameterize this
    special_ad_categories: JSON.stringify(input.specialAdCategories ?? []),
  };
  assertPausedPayload(payload);
  return payload;
}

export function buildAdSetPayload(input: {
  name: string;
  providerCampaignId: string;
  dailyBudgetMinor: number;
  startAt: Date;
  endAt?: Date | null;
  targeting: Record<string, unknown>;
  optimizationGoal: string;
  billingEvent?: string;
}): Record<string, string> {
  const payload: Record<string, string> = {
    name: input.name.trim(),
    campaign_id: input.providerCampaignId,
    // Meta expects budget in minor units of the account currency.
    daily_budget: String(input.dailyBudgetMinor),
    billing_event: input.billingEvent ?? "IMPRESSIONS",
    optimization_goal: input.optimizationGoal,
    targeting: JSON.stringify(input.targeting),
    start_time: input.startAt.toISOString(),
    status: "PAUSED", // hard rule — never parameterize this
  };
  if (input.endAt) payload.end_time = input.endAt.toISOString();
  assertPausedPayload(payload);
  return payload;
}

/**
 * Ad creative from an existing published post. Creatives have no
 * status field on Meta (they cannot spend by themselves); the ad
 * that references the creative is what gets created PAUSED.
 */
export function buildCreativePayload(input: {
  name: string;
  objectStoryId: string;
}): Record<string, string> {
  return {
    name: input.name.trim(),
    object_story_id: input.objectStoryId,
  };
}

export function buildAdPayload(input: {
  name: string;
  providerAdSetId: string;
  providerCreativeId: string;
}): Record<string, string> {
  const payload: Record<string, string> = {
    name: input.name.trim(),
    adset_id: input.providerAdSetId,
    creative: JSON.stringify({ creative_id: input.providerCreativeId }),
    status: "PAUSED", // hard rule — never parameterize this
  };
  assertPausedPayload(payload);
  return payload;
}

/** Worst-case total spend if the ad set runs the full duration. */
export function maxSpendMinor(dailyBudgetMinor: number, durationDays: number): number {
  if (
    !Number.isInteger(dailyBudgetMinor) ||
    dailyBudgetMinor < 0 ||
    !Number.isInteger(durationDays) ||
    durationDays < 0
  ) {
    throw new Error("maxSpendMinor needs non-negative integer budget and days.");
  }
  return dailyBudgetMinor * durationDays;
}

/** 500000 -> "৳5,000", 123456 -> "৳1,234.56", 0 -> "৳0". */
export function formatBDT(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(Math.round(minor));
  const taka = Math.floor(abs / 100);
  const poisha = abs % 100;
  const grouped = taka.toLocaleString("en-US");
  return poisha === 0
    ? `${sign}৳${grouped}`
    : `${sign}৳${grouped}.${String(poisha).padStart(2, "0")}`;
}

/**
 * Parse a typed BDT amount ("500", "500.50", "1,000", "৳500") into
 * minor units. Returns null for anything ambiguous — used for the
 * budget fields and the activation confirmation, where a sloppy
 * parse could approve the wrong amount.
 */
export function parseBDTToMinor(input: string): number | null {
  const cleaned = input.trim().replace(/^৳/, "").replace(/,/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [taka, poisha = ""] = cleaned.split(".");
  const minor = Number(taka) * 100 + Number(poisha.padEnd(2, "0") || "0");
  return Number.isSafeInteger(minor) ? minor : null;
}

/**
 * Activation confirmation: the owner/admin must type the exact daily
 * budget. Compared in minor units so "500", "500.00" and "৳500" all
 * match a ৳500/day budget — but "501" or "50" never do.
 */
export function budgetConfirmationMatches(
  typed: string,
  dailyBudgetMinor: number,
): boolean {
  const parsed = parseBDTToMinor(typed);
  return parsed !== null && parsed === dailyBudgetMinor;
}

/**
 * Shared ad accounts: one ad account (one card) can boost posts for
 * every brand/client in the same workspace when `shared` is true,
 * regardless of its clientId assignment. Tenant isolation is kept by
 * always scoping queries to the workspace first.
 */
export interface AdAccountVisibility {
  clientId: string | null;
  shared: boolean;
}

export function adAccountVisibleToClient(
  account: AdAccountVisibility,
  clientId: string,
): boolean {
  return account.shared || account.clientId === clientId;
}

/** Prisma where-clause: ad accounts usable by a client in a workspace. */
export function adAccountsForClientWhere(workspaceId: string, clientId: string) {
  return {
    workspaceId,
    OR: [{ clientId }, { shared: true }],
  };
}
