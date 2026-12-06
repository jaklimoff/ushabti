/* The days a date may hold. A typo of 9999 for 2026 is a real day, and a
   roadmap drawn out to it is half a million weeks wide; one field must not
   take a board down. Both validators, of a task's date and of an option's
   days, ask this one range. */

export const DAY_MIN = "1900-01-01";
export const DAY_MAX = "2200-12-31";

/** The words a refusal says, so every refusal names the same range. */
export const DAY_RANGE_SAID = `between ${DAY_MIN} and ${DAY_MAX}`;

/** True for a YYYY-MM-DD day inside the range. Two such strings order as their days do. */
export function inDayRange(day: string): boolean {
  return day >= DAY_MIN && day <= DAY_MAX;
}

const DAY = 86_400_000;
/* 0001-01-01 and 9999-12-31: the days a four-digit year can write. */
const FIRST_WRITABLE = Math.round(new Date("0001-01-01T00:00:00Z").getTime() / DAY);
const LAST_WRITABLE = Math.round(Date.UTC(9999, 11, 31) / DAY);

/**
 * The YYYY-MM-DD of a day counted from 1970. Past year 9999 `toISOString`
 * writes `+010000-01-01`, which is no day, so the count stops at the last day
 * a four-digit year can write.
 */
export function dayString(number: number): string {
  if (Number.isNaN(number)) throw new RangeError("No day to write.");
  const at = new Date(Math.min(Math.max(number, FIRST_WRITABLE), LAST_WRITABLE) * DAY);
  const y = String(at.getUTCFullYear()).padStart(4, "0");
  const m = String(at.getUTCMonth() + 1).padStart(2, "0");
  const d = String(at.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
