/**
 * Timezone + queue-slot helpers (M5). Pure functions, no dependencies —
 * IANA timezone math via Intl. All instants are UTC Dates; wall-clock
 * times (queue times, calendar days) are interpreted in a client's
 * timezone. Covered by scripts/test-time.ts.
 */

export const DEFAULT_QUEUE_TIMES = ["11:00", "19:00"];

const QUEUE_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Normalize queue times from a comma-separated string or array.
 * Returns sorted, de-duplicated "HH:mm" values. Throws on invalid input.
 */
export function parseQueueTimes(input: string | string[]): string[] {
  const raw = Array.isArray(input) ? input : input.split(",");
  const times = raw.map((t) => t.trim()).filter(Boolean);
  if (times.length === 0) {
    throw new Error("At least one queue time is required (e.g. 11:00, 19:00).");
  }
  for (const time of times) {
    if (!QUEUE_TIME_RE.test(time)) {
      throw new Error(`Invalid queue time "${time}". Use 24-hour HH:mm, e.g. 11:00.`);
    }
  }
  return [...new Set(times)].sort();
}

interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
  second: number;
}

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

/** Wall-clock time in `timeZone` -> UTC instant. */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  const zoned = zonedParts(new Date(asUtc), timeZone);
  const zonedAsUtc = Date.UTC(
    zoned.year,
    zoned.month - 1,
    zoned.day,
    zoned.hour,
    zoned.minute,
    zoned.second,
  );
  return new Date(asUtc - (zonedAsUtc - asUtc));
}

/** "YYYY-MM-DD" calendar day of an instant in `timeZone`. */
export function dateKeyInTimeZone(date: Date, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  return toDateKey(p.year, p.month, p.day);
}

export function toDateKey(year: number, month: number, day: number): string {
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

export function parseDateKey(key: string): { year: number; month: number; day: number } | null {
  const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [, y, m, d] = match;
  const year = +y;
  const month = +m;
  const day = +d;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Reject overflow dates like 2026-02-31.
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function addDaysToDateKey(key: string, days: number): string {
  const parsed = parseDateKey(key);
  if (!parsed) throw new Error(`Invalid date key "${key}".`);
  const date = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
  return toDateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/** Day of week for a calendar date: 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(dateKey: string): number {
  const parsed = parseDateKey(dateKey);
  if (!parsed) throw new Error(`Invalid date key "${dateKey}".`);
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
}

/** UTC instant of local midnight at the start of `dateKey` in `timeZone`. */
export function startOfDayUtc(dateKey: string, timeZone: string): Date {
  const parsed = parseDateKey(dateKey);
  if (!parsed) throw new Error(`Invalid date key "${dateKey}".`);
  return zonedWallTimeToUtc(parsed.year, parsed.month, parsed.day, 0, 0, timeZone);
}

export interface CalendarCell {
  dateKey: string;
  day: number;
  inMonth: boolean;
}

/**
 * 6-week (42-cell) month grid, Sunday-start, including the spill-over
 * days from adjacent months so every row is a full week.
 */
export function monthGrid(year: number, month: number): CalendarCell[] {
  const firstKey = toDateKey(year, month, 1);
  const gridStart = addDaysToDateKey(firstKey, -dayOfWeek(firstKey));
  return Array.from({ length: 42 }, (_, i) => {
    const dateKey = addDaysToDateKey(gridStart, i);
    const parsed = parseDateKey(dateKey)!;
    return { dateKey, day: parsed.day, inMonth: parsed.month === month };
  });
}

/** Sunday-start week containing `dateKey`: 7 date keys. */
export function weekDateKeys(dateKey: string): string[] {
  const start = addDaysToDateKey(dateKey, -dayOfWeek(dateKey));
  return Array.from({ length: 7 }, (_, i) => addDaysToDateKey(start, i));
}

/** UTC [start, end) range covering the given calendar days in `timeZone`. */
export function dateKeysRangeUtc(
  dateKeys: string[],
  timeZone: string,
): { start: Date; end: Date } {
  const start = startOfDayUtc(dateKeys[0], timeZone);
  const end = startOfDayUtc(addDaysToDateKey(dateKeys[dateKeys.length - 1], 1), timeZone);
  return { start, end };
}

/**
 * Assign the next `count` queue slots strictly after `from`, at the
 * client's queue times in their timezone, skipping occupied instants.
 * Returns UTC Dates in ascending order.
 */
export function assignQueueSlots(options: {
  count: number;
  queueTimes: string[];
  timeZone: string;
  from: Date;
  occupied?: Date[];
}): Date[] {
  const { count, timeZone, from } = options;
  const queueTimes = parseQueueTimes(options.queueTimes);
  const occupied = new Set((options.occupied ?? []).map((d) => d.getTime()));
  const slots: Date[] = [];

  let dateKey = dateKeyInTimeZone(from, timeZone);
  // Safety bound: even with every slot occupied, a year of days is plenty.
  for (let dayOffset = 0; slots.length < count && dayOffset < 370; dayOffset++) {
    const { year, month, day } = parseDateKey(dateKey)!;
    for (const time of queueTimes) {
      if (slots.length >= count) break;
      const [hour, minute] = time.split(":").map(Number);
      const slot = zonedWallTimeToUtc(year, month, day, hour, minute, timeZone);
      if (slot.getTime() <= from.getTime()) continue;
      if (occupied.has(slot.getTime())) continue;
      slots.push(slot);
      occupied.add(slot.getTime());
    }
    dateKey = addDaysToDateKey(dateKey, 1);
  }
  return slots;
}

export function formatTimeInTimeZone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  }).format(date);
}

export function formatDateTimeInTimeZone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(date);
}
