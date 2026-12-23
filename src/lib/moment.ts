/**
 * A moment a request names. `Date` reads years Postgres cannot cast to
 * `timestamptz`, such as `+275760`, and that refusal arrived as a 500. A
 * moment is read here instead: a four-digit year, 0001 to 9999.
 */
export function isMoment(raw: string): boolean {
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) return false;
  const year = at.getUTCFullYear();
  return year >= 1 && year <= 9999;
}

/** A whole number of rows between `min` and `max`, or `fallback` for nothing a number. */
export function readLimit(raw: string | null, fallback: number, min: number, max: number): number {
  const n = Number(raw ?? fallback);
  /* Nothing, zero or no number at all asks for the usual page. */
  if (!Number.isFinite(n) || n === 0) return Math.min(max, Math.max(min, fallback));
  return Math.min(max, Math.max(min, Math.trunc(n)));
}
