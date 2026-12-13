/**
 * Analytics aggregation tests (M7). Run: npx tsx scripts/test-analytics.ts
 * No DB needed — pure functions from src/lib/analytics.ts.
 */
import assert from "node:assert/strict";
import {
  aggregateKpis,
  bestTimeHeatmap,
  buildWeeklyReportMarkdown,
  dailySeries,
  deltaPct,
  engagementRate,
  topPosts,
  type DailyInsightRow,
} from "../src/lib/analytics";

const row = (partial: Partial<DailyInsightRow>): DailyInsightRow => ({
  dateKey: "2026-12-13",
  followers: null,
  reach: null,
  impressions: null,
  profileViews: null,
  engagedUsers: null,
  ...partial,
});

// deltaPct: signs, zero-division, null safety
assert.equal(deltaPct(150, 100), 50);
assert.equal(deltaPct(50, 100), -50);
assert.equal(deltaPct(100, 100), 0);
assert.equal(deltaPct(100, 0), null); // never Infinity
assert.equal(deltaPct(null, 100), null);
assert.equal(deltaPct(100, null), null);
console.log("ok deltaPct");

// engagementRate zero-division
assert.equal(engagementRate(10, 100), 0.1);
assert.equal(engagementRate(10, 0), null);
assert.equal(engagementRate(null, 100), null);
assert.equal(engagementRate(10, null), null);
console.log("ok engagementRate");

// aggregateKpis: sums skip nulls, followers = latest snapshot
const current = [
  row({ dateKey: "2026-12-07", followers: 1000, reach: 100, impressions: 200, engagedUsers: 10 }),
  row({ dateKey: "2026-12-08", followers: null, reach: null, impressions: 300, engagedUsers: 20 }),
  row({ dateKey: "2026-12-13", followers: 1100, reach: 300, impressions: null, engagedUsers: 30 }),
];
const previous = [
  row({ dateKey: "2026-11-30", followers: 900, reach: 200, impressions: 250, engagedUsers: 20 }),
  row({ dateKey: "2026-12-06", followers: 1000, reach: 200, impressions: 250, engagedUsers: 20 }),
];
const kpis = aggregateKpis(current, previous);
assert.equal(kpis.followers.value, 1100);
assert.equal(kpis.followers.previous, 1000);
assert.equal(kpis.followers.deltaPct, 10);
assert.equal(kpis.reach.value, 400); // null day skipped, not zero-filled into sum semantics
assert.equal(kpis.reach.previous, 400);
assert.equal(kpis.reach.deltaPct, 0);
assert.equal(kpis.impressions.value, 500);
assert.equal(kpis.engagedUsers.value, 60);
assert.equal(kpis.engagementRate.value, 60 / 400);
assert.equal(kpis.engagementRate.previous, 40 / 400);
assert.equal(kpis.profileViews.value, null); // all null => no data, not 0
assert.equal(kpis.profileViews.deltaPct, null);
console.log("ok aggregateKpis");

// Empty periods stay null-safe
const empty = aggregateKpis([], []);
assert.equal(empty.reach.value, null);
assert.equal(empty.followers.deltaPct, null);
assert.equal(empty.engagementRate.value, null);
console.log("ok aggregateKpis empty");

// dailySeries: fills missing days, sums accounts, clips range
const series = dailySeries(
  [
    row({ dateKey: "2026-12-11", reach: 50, impressions: 80, engagedUsers: 5 }), // FB
    row({ dateKey: "2026-12-11", reach: 30, impressions: 40, engagedUsers: 3 }), // IG same day
    row({ dateKey: "2026-12-13", reach: 100, impressions: null, engagedUsers: 10 }),
    row({ dateKey: "2026-12-20", reach: 999 }), // outside range
  ],
  "2026-12-10",
  "2026-12-13",
);
assert.deepEqual(
  series.map((p) => [p.dateKey, p.reach, p.impressions, p.engagedUsers]),
  [
    ["2026-12-10", 0, 0, 0],
    ["2026-12-11", 80, 120, 8],
    ["2026-12-12", 0, 0, 0],
    ["2026-12-13", 100, 0, 10],
  ],
);
console.log("ok dailySeries");

// Heatmap timezone bucketing: 2026-12-13 is a Sunday.
// 13:00 UTC = 19:00 Asia/Dhaka same day (Sunday, hour 19).
// 19:30 UTC = 01:30 Dhaka NEXT day (Monday, hour 1) — must not bucket as Sunday 19.
const heat = bestTimeHeatmap(
  [
    { publishedAt: new Date("2026-12-13T13:00:00Z"), engagement: 40 },
    { publishedAt: new Date("2026-12-13T13:30:00Z"), engagement: 20 },
    { publishedAt: new Date("2026-12-13T19:30:00Z"), engagement: 90 },
    { publishedAt: new Date("2026-12-14T05:00:00Z"), engagement: 10 }, // Mon 11:00 Dhaka
  ],
  "Asia/Dhaka",
);
assert.equal(heat.grid[0][19], 60); // Sunday 19:00 Dhaka
assert.equal(heat.counts[0][19], 2);
assert.equal(heat.grid[1][1], 90); // Monday 01:00 Dhaka
assert.equal(heat.grid[1][11], 10);
assert.equal(heat.max, 90);
// Top slot by average: Mon 01:00 avg 90 beats Sun 19:00 avg 30
assert.deepEqual(
  heat.topSlots.map((s) => [s.day, s.hour]),
  [
    [1, 1],
    [0, 19],
    [1, 11],
  ],
);
console.log("ok bestTimeHeatmap timezone");

// topPosts ranking + rate
const ranked = topPosts(
  [
    { id: "a", title: "A", platform: "facebook", reach: 1000, impressions: 1200, engagement: 50, publishedAt: null },
    { id: "b", title: "B", platform: "instagram", reach: 200, impressions: 250, engagement: 80, publishedAt: null },
    { id: "c", title: "C", platform: "facebook", reach: null, impressions: null, engagement: 80, publishedAt: null },
  ],
  2,
);
assert.deepEqual(ranked.map((p) => p.id), ["b", "c"]); // engagement desc, reach breaks tie
assert.equal(ranked[0].engagementRate, 0.4);
assert.equal(ranked[1].engagementRate, null);
console.log("ok topPosts");

// Weekly report markdown: real numbers, honest no-data
const report = buildWeeklyReportMarkdown({
  clientName: "Krishi Bazar",
  periodStartKey: "2026-12-07",
  periodEndKey: "2026-12-13",
  kpis,
  postsPublished: 14,
  commentsReceived: 25,
  leads: 6,
  topPosts: ranked,
  bestSlots: heat.topSlots,
  platformSplit: [
    { platform: "facebook", reach: 300, engagement: 120 },
    { platform: "instagram", reach: null, engagement: 45 },
  ],
});
assert.match(report, /Krishi Bazar — Weekly Social Media Report/);
assert.match(report, /Reach: 400/);
assert.match(report, /Posts published: 14/);
assert.match(report, /leads: 6/);
assert.match(report, /Monday around 1:00 AM/);
assert.match(report, /instagram: reach —/);
const emptyReport = buildWeeklyReportMarkdown({
  clientName: "TurfFlow",
  periodStartKey: "2026-12-07",
  periodEndKey: "2026-12-13",
  kpis: empty,
  postsPublished: 0,
  commentsReceived: 0,
  leads: 0,
  topPosts: [],
  bestSlots: [],
  platformSplit: [],
});
assert.match(emptyReport, /No post insights yet/);
assert.match(emptyReport, /Engagement rate: no data/);
console.log("ok weekly report");

console.log("All analytics tests passed.");
