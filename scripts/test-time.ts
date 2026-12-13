/**
 * Timezone / queue-slot tests (M5). Run: npx tsx scripts/test-time.ts
 * No DB needed — pure functions from src/lib/time.ts.
 */
import assert from "node:assert/strict";
import {
  addDaysToDateKey,
  assignQueueSlots,
  dateKeyInTimeZone,
  dateKeysRangeUtc,
  formatTimeInTimeZone,
  monthGrid,
  parseDateKey,
  parseQueueTimes,
  startOfDayUtc,
  weekDateKeys,
  zonedWallTimeToUtc,
} from "../src/lib/time";

const DHAKA = "Asia/Dhaka"; // UTC+6, no DST

// parseQueueTimes: normalize, sort, dedupe, reject junk
assert.deepEqual(parseQueueTimes("19:00, 11:00,11:00"), ["11:00", "19:00"]);
assert.deepEqual(parseQueueTimes(["09:30"]), ["09:30"]);
assert.throws(() => parseQueueTimes("25:00"));
assert.throws(() => parseQueueTimes("11am"));
assert.throws(() => parseQueueTimes(""));
console.log("ok parseQueueTimes");

// Wall time -> UTC in Dhaka: 11:00 Dhaka = 05:00 UTC
assert.equal(
  zonedWallTimeToUtc(2026, 12, 14, 11, 0, DHAKA).toISOString(),
  "2026-12-14T05:00:00.000Z",
);
assert.equal(
  startOfDayUtc("2026-12-14", DHAKA).toISOString(),
  "2026-12-13T18:00:00.000Z",
);
assert.equal(dateKeyInTimeZone(new Date("2026-12-13T19:00:00Z"), DHAKA), "2026-12-14");
assert.equal(formatTimeInTimeZone(new Date("2026-12-14T13:00:00Z"), DHAKA), "19:00");
console.log("ok zoned conversions");

// Date keys
assert.equal(parseDateKey("2026-02-31"), null);
assert.equal(parseDateKey("14-12-2026"), null);
assert.equal(addDaysToDateKey("2026-12-31", 1), "2027-01-01");
assert.equal(addDaysToDateKey("2026-03-01", -1), "2026-02-28");
console.log("ok date keys");

// Month grid: December 2026 starts on a Tuesday, so the Sunday-start
// grid begins 2026-11-29 and ends 2027-01-09 (42 cells).
const grid = monthGrid(2026, 12);
assert.equal(grid.length, 42);
assert.equal(grid[0].dateKey, "2026-11-29");
assert.equal(grid[0].inMonth, false);
assert.equal(grid[2].dateKey, "2026-12-01");
assert.equal(grid[2].inMonth, true);
assert.equal(grid[41].dateKey, "2027-01-09");
assert.equal(grid.filter((c) => c.inMonth).length, 31);
// February 2027 (28 days, starts Monday): grid 2027-01-31 .. 2027-03-13
const feb = monthGrid(2027, 2);
assert.equal(feb[0].dateKey, "2027-01-31");
assert.equal(feb.filter((c) => c.inMonth).length, 28);
assert.equal(feb[41].dateKey, "2027-03-13");
console.log("ok month grid boundaries");

// Week: 2026-12-13 is a Sunday; week is 13..19 Dec.
assert.deepEqual(weekDateKeys("2026-12-16"), [
  "2026-12-13",
  "2026-12-14",
  "2026-12-15",
  "2026-12-16",
  "2026-12-17",
  "2026-12-18",
  "2026-12-19",
]);
const range = dateKeysRangeUtc(weekDateKeys("2026-12-16"), DHAKA);
assert.equal(range.start.toISOString(), "2026-12-12T18:00:00.000Z");
assert.equal(range.end.toISOString(), "2026-12-19T18:00:00.000Z");
console.log("ok week range");

// Queue slots in Dhaka: from Sun 2026-12-13 10:00 Dhaka (04:00 UTC),
// queue 11:00/19:00 -> today 11:00, today 19:00, tomorrow 11:00...
const from = new Date("2026-12-13T04:00:00Z");
const slots = assignQueueSlots({
  count: 4,
  queueTimes: ["11:00", "19:00"],
  timeZone: DHAKA,
  from,
});
assert.deepEqual(
  slots.map((s) => s.toISOString()),
  [
    "2026-12-13T05:00:00.000Z", // 11:00 Dhaka
    "2026-12-13T13:00:00.000Z", // 19:00 Dhaka
    "2026-12-14T05:00:00.000Z",
    "2026-12-14T13:00:00.000Z",
  ],
);

// Exactly at a slot time -> that slot is skipped (strictly after).
const atSlot = assignQueueSlots({
  count: 1,
  queueTimes: ["11:00", "19:00"],
  timeZone: DHAKA,
  from: new Date("2026-12-13T05:00:00Z"),
});
assert.equal(atSlot[0].toISOString(), "2026-12-13T13:00:00.000Z");

// Occupied slots are skipped.
const withOccupied = assignQueueSlots({
  count: 2,
  queueTimes: ["11:00", "19:00"],
  timeZone: DHAKA,
  from,
  occupied: [new Date("2026-12-13T05:00:00Z"), new Date("2026-12-13T13:00:00Z")],
});
assert.deepEqual(
  withOccupied.map((s) => s.toISOString()),
  ["2026-12-14T05:00:00.000Z", "2026-12-14T13:00:00.000Z"],
);

// A week of 14 posts at 2/day fills exactly 7 days.
const week = assignQueueSlots({
  count: 14,
  queueTimes: ["11:00", "19:00"],
  timeZone: DHAKA,
  from: new Date("2026-12-12T18:00:00Z"), // 2026-12-13 00:00 Dhaka
});
assert.equal(week.length, 14);
assert.equal(dateKeyInTimeZone(week[0], DHAKA), "2026-12-13");
assert.equal(dateKeyInTimeZone(week[13], DHAKA), "2026-12-19");
console.log("ok queue slot assignment (Asia/Dhaka)");

console.log("\nAll time tests passed.");
