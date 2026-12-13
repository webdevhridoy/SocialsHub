/**
 * Ads safety tests (M8). Run: npx tsx scripts/test-ads.ts
 * No DB needed — pure functions from src/lib/ads.ts.
 * The core assertion: EVERY create payload is status=PAUSED.
 */
import assert from "node:assert/strict";
import {
  assertPausedPayload,
  budgetConfirmationMatches,
  buildAdPayload,
  buildAdSetPayload,
  buildCampaignPayload,
  buildCreativePayload,
  buildTargetingSpec,
  formatBDT,
  maxSpendMinor,
  optimizationGoalForObjective,
  parseBDTToMinor,
  validateBoostInput,
  type BoostInput,
} from "../src/lib/ads";

const CAP = 500_000; // ৳5,000/day default workspace cap

const valid: BoostInput = {
  name: "Krishi Bazar — Smart Nirani boost",
  objective: "OUTCOME_ENGAGEMENT",
  dailyBudgetMinor: 50_000, // ৳500/day
  durationDays: 7,
  ageMin: 25,
  ageMax: 55,
};

// Happy path
assert.deepEqual(validateBoostInput(valid, CAP), { ok: true, errors: [] });
console.log("ok validateBoostInput happy path");

// Cap enforcement: at cap ok, one poisha over rejected
assert.equal(validateBoostInput({ ...valid, dailyBudgetMinor: CAP }, CAP).ok, true);
const overCap = validateBoostInput({ ...valid, dailyBudgetMinor: CAP + 1 }, CAP);
assert.equal(overCap.ok, false);
assert.match(overCap.errors.join(" "), /exceeds the workspace cap/);
console.log("ok budget cap rejection");

// Budget / duration / age / objective rules
for (const bad of [
  { dailyBudgetMinor: 0 },
  { dailyBudgetMinor: -100 },
  { dailyBudgetMinor: 100.5 },
  { durationDays: 0 },
  { durationDays: 91 },
  { durationDays: 2.5 },
  { ageMin: 12 },
  { ageMax: 66 },
  { ageMin: 50, ageMax: 40 },
  { objective: "OUTCOME_EVERYTHING" },
  { name: "  " },
  { countries: [] },
  { countries: ["Bangladesh"] },
  { genders: [3] },
  { interests: [{ id: "abc", name: "Farming" }] },
  { specialAdCategories: ["WHATEVER"] },
]) {
  assert.equal(
    validateBoostInput({ ...valid, ...bad }, CAP).ok,
    false,
    `expected rejection for ${JSON.stringify(bad)}`,
  );
}
assert.equal(validateBoostInput(valid, 0).ok, false); // broken cap config
console.log("ok validation rules");

// Targeting defaults: BD, ages, no gender restriction
assert.deepEqual(buildTargetingSpec({ ageMin: 25, ageMax: 55 }), {
  geo_locations: { countries: ["BD"] },
  age_min: 25,
  age_max: 55,
});
assert.deepEqual(
  buildTargetingSpec({
    ageMin: 18,
    ageMax: 65,
    genders: [2],
    countries: ["BD", "IN"],
    interests: [{ id: "6003139266461", name: "Agriculture" }],
  }),
  {
    geo_locations: { countries: ["BD", "IN"] },
    age_min: 18,
    age_max: 65,
    genders: [2],
    flexible_spec: [
      { interests: [{ id: "6003139266461", name: "Agriculture" }] },
    ],
  },
);
// Both genders = unrestricted, field omitted
assert.equal(
  "genders" in buildTargetingSpec({ ageMin: 18, ageMax: 65, genders: [1, 2] }),
  false,
);
console.log("ok buildTargetingSpec");

// HARD RULE: every create payload is PAUSED
const campaign = buildCampaignPayload({
  name: valid.name,
  objective: "OUTCOME_ENGAGEMENT",
});
assert.equal(campaign.status, "PAUSED");
assert.equal(campaign.objective, "OUTCOME_ENGAGEMENT");
assert.equal(campaign.special_ad_categories, "[]");

const adSet = buildAdSetPayload({
  name: valid.name,
  providerCampaignId: "120200000000000001",
  dailyBudgetMinor: valid.dailyBudgetMinor,
  startAt: new Date("2026-12-14T00:00:00Z"),
  endAt: new Date("2026-12-21T00:00:00Z"),
  targeting: buildTargetingSpec(valid),
  optimizationGoal: optimizationGoalForObjective("OUTCOME_ENGAGEMENT"),
});
assert.equal(adSet.status, "PAUSED");
assert.equal(adSet.daily_budget, "50000"); // minor units, as Meta expects
assert.equal(adSet.campaign_id, "120200000000000001");
assert.equal(adSet.optimization_goal, "POST_ENGAGEMENT");
assert.equal(adSet.billing_event, "IMPRESSIONS");
assert.deepEqual(JSON.parse(adSet.targeting), buildTargetingSpec(valid));

const ad = buildAdPayload({
  name: valid.name,
  providerAdSetId: "120200000000000002",
  providerCreativeId: "120200000000000003",
});
assert.equal(ad.status, "PAUSED");
assert.deepEqual(JSON.parse(ad.creative), {
  creative_id: "120200000000000003",
});

// Creative references the existing post; it has no status of its own
assert.deepEqual(
  buildCreativePayload({ name: valid.name, objectStoryId: "123_456" }),
  { name: valid.name, object_story_id: "123_456" },
);
console.log("ok PAUSED in every create payload");

// assertPausedPayload refuses anything else — the last line of defense
assert.throws(() => assertPausedPayload({ status: "ACTIVE" }), /SAFETY/);
assert.throws(() => assertPausedPayload({}), /SAFETY/);
assert.doesNotThrow(() => assertPausedPayload({ status: "PAUSED" }));
console.log("ok assertPausedPayload");

// Optimization goals
assert.equal(optimizationGoalForObjective("OUTCOME_TRAFFIC"), "LINK_CLICKS");
assert.equal(optimizationGoalForObjective("OUTCOME_AWARENESS"), "REACH");
assert.equal(optimizationGoalForObjective("OUTCOME_LEADS"), "LEAD_GENERATION");
assert.equal(optimizationGoalForObjective("OUTCOME_SALES"), "OFFSITE_CONVERSIONS");
console.log("ok optimization goals");

// Money math + display
assert.equal(maxSpendMinor(50_000, 7), 350_000);
assert.equal(maxSpendMinor(0, 7), 0);
assert.throws(() => maxSpendMinor(-1, 7));
assert.equal(formatBDT(500_000), "৳5,000");
assert.equal(formatBDT(123_456), "৳1,234.56");
assert.equal(formatBDT(0), "৳0");
assert.equal(formatBDT(50), "৳0.50");
assert.equal(formatBDT(-50_000), "-৳500");
console.log("ok maxSpendMinor + formatBDT");

// BDT parsing (strict — activation confirmation depends on it)
assert.equal(parseBDTToMinor("500"), 50_000);
assert.equal(parseBDTToMinor("500.50"), 50_050);
assert.equal(parseBDTToMinor("1,000"), 100_000);
assert.equal(parseBDTToMinor("৳500"), 50_000);
assert.equal(parseBDTToMinor(" 500.5 "), 50_050);
for (const bad of ["", "abc", "500.505", "-500", "5 00", "500.", ".5", "1e3"]) {
  assert.equal(parseBDTToMinor(bad), null, `expected null for "${bad}"`);
}
console.log("ok parseBDTToMinor");

// Activation confirmation must match the daily budget exactly
assert.equal(budgetConfirmationMatches("500", 50_000), true);
assert.equal(budgetConfirmationMatches("500.00", 50_000), true);
assert.equal(budgetConfirmationMatches("501", 50_000), false);
assert.equal(budgetConfirmationMatches("50", 50_000), false);
assert.equal(budgetConfirmationMatches("", 50_000), false);
console.log("ok budgetConfirmationMatches");

console.log("All ads tests passed.");
