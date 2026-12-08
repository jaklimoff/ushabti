/**
 * How many rows one statement carries. Postgres takes at most 65,535
 * parameters a statement, so a write of thousands of rows goes in pieces of
 * this size: few enough statements, and far from the limit at any width.
 */
export const BATCH = 500;

export function batches<T>(items: T[], size = BATCH): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size));
  return out;
}
